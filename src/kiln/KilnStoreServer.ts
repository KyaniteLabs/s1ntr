import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { validatorLruGet, validatorLruSet } from '../core/validators/types.js';
import { STANDARD_OFFER_TIERS, buildPackPricing, evaluateOfferEconomics, validateStickerSvgSafety, type CertifiedStickerEdition, } from './StickerPrepress.js';
import { buildStorefrontCsp, renderKilnStorefrontHtml, renderSonicPlayHtml, buildWebMcpDeclaration } from './storefrontHtml.js';
import { generateLookupToken, handlePrintfulSandboxEventAsync, handlePrintifySandboxEventAsync, handleStripeSandboxEventAsync, verifyWebhookSignature, type AnyOrderLedger, type AsyncOrderLedger, type FakePodRail, type OrderLedger, type PodOrder, } from './PodSandbox.js';
export interface KilnSandboxOptions {
  ledger: OrderLedger | AsyncOrderLedger;
  rails: { printful: FakePodRail; printify: FakePodRail };
  webhookSecrets: { stripe: string; printful: string; printify: string };
}
export type PaymentProofVerifier = (
  proof: string,
  request: unknown,
) => Promise<{ valid: boolean; receiptId?: string; reason?: string }>;
export interface KilnStoreServerOptions {
  editions: readonly CertifiedStickerEdition[];
  printAssetsReady?: boolean;
  canonicalOrigin?: string;
  ledger?: OrderLedger | AsyncOrderLedger;
  sandbox?: KilnSandboxOptions;
  verifyPaymentProof?: PaymentProofVerifier;
}
const MCP_TOOLS = [
  {
    name: 'kiln_list_catalog',
    description: 'List print-certified k1ln.dev sticker editions with DPI, bleed, and Compost seed lineage.',
    inputSchema: { type: 'object', properties: { medium: { type: 'string' }, maxPriceCents: { type: 'number' }, }, },
  },
  {
    name: 'kiln_inspect_edition',
    description: 'Inspect one sticker edition including RIP CutContour/White_Spot layers and SHA-256 cert.',
    inputSchema: { type: 'object', required: ['sku'], properties: { sku: { type: 'string' } }, },
  },
  {
    name: 'kiln_build_pack',
    description: 'Compute pack price, shipping, savings, and verified >=40% pack margin economics.',
    inputSchema: { type: 'object', required: ['skus'], properties: { skus: { type: 'array', items: { type: 'string' } } }, },
  },
  {
    name: 'kiln_create_acp_checkout',
    description: 'Initiate a fail-closed Stripe ACP checkout session for certified sticker SKUs.',
    inputSchema: { type: 'object', required: ['skus'], properties: { skus: { type: 'array', items: { type: 'string' } } }, },
  },
  {
    name: 'kiln_track_order',
    description: 'Fetch live fulfillment and carrier tracking state for one order id with its lookupToken.',
    inputSchema: { type: 'object', required: ['orderId', 'lookupToken'], properties: { orderId: { type: 'string' }, lookupToken: { type: 'string' } }, },
  },
  {
    name: 'kiln_commission_sticker',
    description: 'Request a custom S1NTR sticker commission gated by an x402 $0.50 compute deposit.',
    inputSchema: { type: 'object', required: ['prompt'], properties: { prompt: { type: 'string' }, medium: { type: 'string' }, paymentProof: { type: 'string' }, }, },
  },
] as const;
const LINK_HEADER = [
  '</.well-known/api-catalog>; rel="api-catalog"',
  '</.well-known/ai-catalog.json>; rel="ai-catalog"',
  '</.well-known/agent-card.json>; rel="describedby"',
  '</.well-known/agent-skills/index.json>; rel="agent-skills"; type="application/json"',
  '</.well-known/acp-catalog.json>; rel="item"',
  '</.well-known/poppy.json>; rel="payment-capabilities"',
  '</.well-known/webmcp.json>; rel="webmcp-manifest"',
  '</mcp/server-card>; rel="mcp-server-card"',
  '</sitemap.xml>; rel="sitemap"; type="application/xml"',
  '</llms.txt>; rel="alternate"; type="text/plain"',
].join(', ');
const AGENT_SKILL_MD = [
  '---',
  'name: k1ln-shop',
  'description: Browse certified S1NTR die-cut vinyl stickers, verify margins, and check out via MCP/ACP/x402.',
  '---',
  '',
  '# k1ln.dev Sticker Shop Skill',
  '',
  '1. Discover certified SKUs via `GET /api/catalog` or MCP `kiln_list_catalog`.',
  '2. Inspect prepress SHA-256 receipts via `GET /api/editions/<sku>` or MCP `kiln_inspect_edition`.',
  '3. Price margin-safe packs (>=40% floor on packs) via MCP `kiln_build_pack`.',
  '4. Create fail-closed ACP checkouts via MCP `kiln_create_acp_checkout`.',
  '5. Track orders with `orderId` + `lookupToken` via MCP `kiln_track_order`.',
  '6. Request custom commissions ($0.50 x402 deposit) via MCP `kiln_commission_sticker`.',
].join('\n');
const AGENT_SKILL_DIGEST = `sha256:${createHash('sha256').update(AGENT_SKILL_MD, 'utf8').digest('hex')}`;
function xmlEscape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const BASE_SECURITY_HEADERS: Record<string, string> = { 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'strict-origin-when-cross-origin', };
const MAX_PACK_SKUS = 100;
function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders: Record<string, string> = {}): void {
  const payload = JSON.stringify(body, null, 2);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...BASE_SECURITY_HEADERS, ...extraHeaders, });
  res.end(payload);
}
function tokensEqual(expected: string | undefined, supplied: string): boolean {
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(supplied, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
async function readRawBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buf.length;
    if (bytes > 262_144) {
      const err = new Error('payload_too_large') as Error & { code?: string };
      err.code = 'payload_too_large';
      throw err;
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8').trim();
}
async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const raw = await readRawBody(req);
  return raw ? JSON.parse(raw) : {};
}
function renderCatalogMarkdown(certified: readonly CertifiedStickerEdition[], ready: boolean): string {
  const lines = [
    '# k1ln.dev — Autonomous S1NTR Sticker Shop',
    '',
    `Readiness: ${ready ? 'ready (checkout armed)' : 'fail-closed (awaiting live POD credentials)'}`,
    '',
    '## Certified Editions',
    '',
    ...certified.map(
      (e) => `- **${e.title}** (\`${e.sku}\`) — medium \`${e.medium}\`, single \`$${(e.singlePriceCents / 100).toFixed(2)}\` + shipping, ${e.cert.dpi} DPI, bleed \`${e.cert.bleedMm}mm\`, cert \`${e.cert.packetSha256.slice(0, 12)}\``,
    ),
    '',
    '## Pricing Tiers (Margin Circuit-Breaker >= 40% on Packs)',
    '',
    '- 3-Pack Curated: $16.00 + $3.99 US shipping',
    '- 5-Pack Starter Stack: $24.00 (free US shipping)',
    '- 10-Pack Vault: $39.00 (free US shipping)',
    '- Bespoke Commission: $0.50 x402 compute deposit credited toward $19.00 3-pack',
    '',
    '## Agent Endpoints',
    '',
    '- `POST /mcp` (JSON-RPC 2.0 MCP tools)',
    '- `POST /a2a/v1` (A2A discovery & status)',
    '- `GET /.well-known/acp-catalog.json` (Stripe ACP product feed)',
    '- `GET /.well-known/agent-card.json` (A2A agent card)',
  ];
  return lines.join('\n');
}
function wantsMarkdown(req: IncomingMessage): boolean {
  const accept = String(req.headers.accept ?? '');
  return accept.includes('text/markdown');
}
interface PrecomputedResponse { status: number; headers: Record<string, string>; body: Buffer; }
const SEARCH_CACHE_MAX_ENTRIES = 256;
function makeStaticJson(body: unknown, extraHeaders: Record<string, string> = {}): PrecomputedResponse {
  const buf = Buffer.from(JSON.stringify(body, null, 2), 'utf8');
  return {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': String(buf.byteLength), ...BASE_SECURITY_HEADERS, ...extraHeaders, },
    body: buf,
  };
}
function makeStaticText(contentType: string, body: string, extraHeaders: Record<string, string> = {}): PrecomputedResponse {
  const buf = Buffer.from(body, 'utf8');
  const headers: Record<string, string> = { 'content-type': contentType, 'content-length': String(buf.byteLength), ...BASE_SECURITY_HEADERS, ...extraHeaders, };
  if (contentType.startsWith('text/html')) { headers['content-security-policy'] = buildStorefrontCsp(body, true); }
  return { status: 200, headers, body: buf, };
}
function sendPrecomputed(res: ServerResponse, resp: PrecomputedResponse): void {
  res.writeHead(resp.status, resp.headers);
  res.end(resp.body);
}
export function createKilnRequestHandler(options: KilnStoreServerOptions) {
  const canonicalOrigin = (options.canonicalOrigin ?? 'https://k1ln.dev').replace(/\/+$/, '');
  const printAssetsReady = options.printAssetsReady ?? (typeof process !== 'undefined' && process.env?.PRINT_ASSETS_READY === '1');
  const configConflict = printAssetsReady && Boolean(options.sandbox);
  const effectiveReady = printAssetsReady && !configConflict;
  const activeLedger: AnyOrderLedger | undefined = configConflict ? undefined : (options.sandbox?.ledger ?? options.ledger);
  const certified = options.editions.filter((e) => (
    e.cert.approved
    && e.ipVerdict.approved
    && (e.qa ? e.qa.approved : true)
    && validateStickerSvgSafety(e.previewSvg).length === 0
    && validateStickerSvgSafety(e.cert.cutContourSvg).length === 0
    && validateStickerSvgSafety(e.cert.whiteUnderbaseSvg).length === 0
  ));
  const bySku = new Map(certified.map((e) => [e.sku, e]));
  const editionRespBySku = new Map(certified.map((e) => [e.sku, makeStaticJson(e)]));
  const playRespByHash = new Map(certified .filter((e) => e.playHash) .map((e) => [e.playHash!, makeStaticText('text/html; charset=utf-8', renderSonicPlayHtml(e))]),);
  const catalogMarkdown = renderCatalogMarkdown(certified, effectiveReady);
  const homeMdResp = makeStaticText('text/markdown; charset=utf-8', catalogMarkdown, { vary: 'Accept', link: LINK_HEADER, });
  const homeHtmlResp = makeStaticText('text/html; charset=utf-8', renderKilnStorefrontHtml(certified, { printAssetsReady: effectiveReady, canonicalOrigin }), { vary: 'Accept', link: LINK_HEADER },);
  const catalogResp = makeStaticJson({
    schemaVersion: 'k1ln.catalog/1.0',
    certifiedCount: certified.length,
    editions: certified.map((e) => ({
      sku: e.sku,
      slug: e.slug,
      title: e.title,
      titleEs: e.titleEs,
      medium: e.medium,
      originModel: e.originModel,
      seedIds: e.seedIds,
      singlePriceCents: e.singlePriceCents,
      playHash: e.playHash ?? null,
      dpi: e.cert.dpi,
      bleedMm: e.cert.bleedMm,
      packetSha256: e.cert.packetSha256,
    })),
  });
  const faviconResp = makeStaticText(
    'image/svg+xml; charset=utf-8',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="14" fill="#1b1815"/><circle cx="32" cy="32" r="18" fill="none" stroke="#c44a27" stroke-width="6"/><circle cx="32" cy="32" r="7" fill="#f3ede2"/></svg>',
  );
  const robotsResp = makeStaticText('text/plain; charset=utf-8', 'User-agent: *\nAllow: /\nContent-Signal: search=yes, ai-input=yes, ai-train=no\n',);
  const llmsResp = makeStaticText('text/plain; charset=utf-8', catalogMarkdown);
  const agentCardResp = makeStaticJson({
    name: 'k1ln.dev Sticker Studio',
    url: canonicalOrigin,
    protocol: 'a2a/v1',
    endpoints: { mcp: `${canonicalOrigin}/mcp`, a2a: `${canonicalOrigin}/a2a/v1` },
    capabilities: ['catalog', 'prepress-certification', 'pack-builder', 'acp-checkout', 'x402-commission'],
  });
  const apiCatalogResp = makeStaticJson({
    linkset: [
      {
        anchor: canonicalOrigin,
        'service-desc': [{ href: `${canonicalOrigin}/.well-known/agent-card.json`, type: 'application/json' }],
        'service-doc': [{ href: `${canonicalOrigin}/llms.txt`, type: 'text/plain' }],
      },
    ],
  });
  const webmcpResp = makeStaticJson(buildWebMcpDeclaration(canonicalOrigin));
  const aiCatalogResp = makeStaticJson({
    schemaVersion: '1.0',
    site: canonicalOrigin,
    services: [
      { id: 'mcp', protocol: 'mcp', endpoint: `${canonicalOrigin}/mcp`, serverCard: `${canonicalOrigin}/mcp/server-card` },
      { id: 'a2a', protocol: 'a2a/v1', endpoint: `${canonicalOrigin}/a2a/v1`, card: `${canonicalOrigin}/.well-known/agent-card.json` },
      { id: 'acp', protocol: 'stripe-acp/2026', feed: `${canonicalOrigin}/.well-known/acp-catalog.json` },
      { id: 'webmcp', protocol: 'w3c-webmcp', manifest: `${canonicalOrigin}/.well-known/webmcp.json` },
      { id: 'x402', protocol: 'x402', depositCents: 50, currency: 'USD', tool: 'kiln_commission_sticker' },
      { id: 'docs', protocol: 'llms.txt', url: `${canonicalOrigin}/llms.txt` },
    ],
  });
  const poppyResp = makeStaticJson({
    schemaVersion: 'poppy/1.0',
    merchant: canonicalOrigin,
    currency: 'USD',
    ready: effectiveReady,
    protocols: ['stripe-acp/2026', 'x402'],
    commissionDepositCents: 50,
    marginFloorPackPercent: 40,
  });
  const agentSkillsIndexResp = makeStaticJson({
    $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
    skills: [
      {
        name: 'k1ln-shop',
        type: 'skill-md',
        description: 'Browse certified S1NTR sticker editions, price margin-safe packs, and use MCP/ACP/x402 commerce.',
        url: '/.well-known/agent-skills/k1ln-shop/SKILL.md',
        digest: AGENT_SKILL_DIGEST,
      },
    ],
  });
  const agentSkillMdResp = makeStaticText('text/markdown; charset=utf-8', AGENT_SKILL_MD);
  const mcpServerCardResp = makeStaticJson({
    name: 'k1ln-shop-mcp',
    version: '1.0.0',
    endpoint: `${canonicalOrigin}/mcp`,
    transport: 'streamable-http',
    tools: MCP_TOOLS,
  });
  const sitemapResp = makeStaticText(
    'application/xml; charset=utf-8',
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...[
        `${canonicalOrigin}/`,
        `${canonicalOrigin}/llms.txt`,
        ...certified.filter((e) => e.playHash).map((e) => `${canonicalOrigin}/play/${e.playHash}`),
      ].map((u) => `  <url><loc>${xmlEscape(u)}</loc></url>`),
      '</urlset>',
    ].join('\n'),
  );
  const acpCatalogResp = makeStaticJson({
    protocol: 'stripe-acp/2026',
    currency: 'USD',
    ready: effectiveReady,
    offers: STANDARD_OFFER_TIERS,
    items: certified.map((e) => ({ id: e.sku, title: e.title, medium: e.medium, priceCents: e.singlePriceCents, certSha256: e.cert.packetSha256, })),
  });
  const searchIndex = certified.map((e) => ({
    skuLower: e.sku.toLowerCase(),
    titleLower: e.title.toLowerCase(),
    titleEsLower: e.titleEs.toLowerCase(),
    promptLower: e.prompt.toLowerCase(),
    mediumLower: e.medium.toLowerCase(),
    result: {
      sku: e.sku,
      title: e.title,
      medium: e.medium,
      url: `${canonicalOrigin}/api/editions/${encodeURIComponent(e.sku)}`,
      singlePriceCents: e.singlePriceCents,
    },
  }));
  const searchCache = new Map<string, PrecomputedResponse>();
  const readinessSnapshot = () => {
    const pack3 = evaluateOfferEconomics(STANDARD_OFFER_TIERS['pack-3']);
    const pack5 = evaluateOfferEconomics(STANDARD_OFFER_TIERS['pack-5']);
    const pack10 = evaluateOfferEconomics(STANDARD_OFFER_TIERS['pack-10']);
    const marginsOk = pack3.approved && pack5.approved && pack10.approved;
    const certsValid = certified.length > 0 && certified.every((e) => /^[0-9a-f]{64}$/.test(e.cert.packetSha256));
    const ready = effectiveReady && marginsOk && certsValid;
    return {
      ready,
      printAssetsReady: effectiveReady,
      certifiedCount: certified.length,
      quarantinedCount: options.editions.length - certified.length,
      marginsOk,
      certsValid,
      tiers: {
        pack3: { approved: pack3.approved, margin: pack3.contributionMargin },
        pack5: { approved: pack5.approved, margin: pack5.contributionMargin },
        pack10: { approved: pack10.approved, margin: pack10.contributionMargin },
      },
    };
  };
  return async function handleKilnRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (configConflict) {
      sendJson(res, 503, {
        ok: false,
        error: 'KILN_CONFIG_CONFLICT',
        message: 'PRINT_ASSETS_READY and KILN_SANDBOX cannot both be enabled',
      });
      return;
    }
    const rawHostHeader = req.headers.host;
    const rawUrl = req.url ?? '/';
    const isSimplePath = rawUrl.startsWith('/') && !rawUrl.includes('#');
    const qIdx = isSimplePath ? rawUrl.indexOf('?') : -1;
    let parsedUrl: URL | null = null;
    const getParsedUrl = (): URL => {
      if (!parsedUrl) parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
      return parsedUrl;
    };
    const pathname = isSimplePath ? (qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx)) : getParsedUrl().pathname;
    if (typeof rawHostHeader === 'string' && rawHostHeader.length > 0) {
      const colonIdx = rawHostHeader.indexOf(':');
      const rawHost = (colonIdx === -1 ? rawHostHeader : rawHostHeader.slice(0, colonIdx)).toLowerCase();
      if (rawHost === 'kiln.dev' || rawHost === 'www.kiln.dev' || rawHost === 'www.k1ln.dev') {
        const u = getParsedUrl();
        res.writeHead(301, { location: `${canonicalOrigin}${u.pathname}${u.search}` });
        res.end();
        return;
      }
    }
    if (req.method === 'GET') {
      if (pathname === '/') {
        sendPrecomputed(res, wantsMarkdown(req) ? homeMdResp : homeHtmlResp);
        return;
      }
      if (pathname === '/api/catalog') {
        sendPrecomputed(res, catalogResp);
        return;
      }
      if (pathname === '/api/ready') {
        const snap = readinessSnapshot();
        sendJson(res, snap.ready ? 200 : 503, snap);
        return;
      }
      if (pathname.startsWith('/api/editions/')) {
        let sku: string;
        try {
          sku = decodeURIComponent(pathname.slice('/api/editions/'.length));
        } catch {
          sendJson(res, 400, { error: 'invalid_sku_encoding' });
          return;
        }
        const resp = editionRespBySku.get(sku);
        if (!resp) {
          sendJson(res, 404, { error: 'edition_not_found', sku });
          return;
        }
        sendPrecomputed(res, resp);
        return;
      }
      if (pathname.startsWith('/play/')) {
        const hash = pathname.slice('/play/'.length);
        const resp = playRespByHash.get(hash);
        if (!resp) {
          sendJson(res, 404, { error: 'sonic_edition_not_found', hash });
          return;
        }
        sendPrecomputed(res, resp);
        return;
      }
      if (pathname === '/favicon.svg' || pathname === '/favicon.ico') {
        sendPrecomputed(res, faviconResp);
        return;
      }
      if (pathname === '/robots.txt') {
        sendPrecomputed(res, robotsResp);
        return;
      }
      if (pathname === '/llms.txt') {
        sendPrecomputed(res, llmsResp);
        return;
      }
      if (pathname === '/.well-known/agent-card.json') {
        sendPrecomputed(res, agentCardResp);
        return;
      }
      if (pathname === '/.well-known/api-catalog') {
        sendPrecomputed(res, apiCatalogResp);
        return;
      }
      if (pathname === '/.well-known/webmcp.json') {
        sendPrecomputed(res, webmcpResp);
        return;
      }
      if (pathname === '/.well-known/ai-catalog.json') {
        sendPrecomputed(res, aiCatalogResp);
        return;
      }
      if (pathname === '/.well-known/poppy.json') {
        sendPrecomputed(res, poppyResp);
        return;
      }
      if (pathname === '/.well-known/agent-skills/index.json') {
        sendPrecomputed(res, agentSkillsIndexResp);
        return;
      }
      if (pathname === '/.well-known/agent-skills/k1ln-shop/SKILL.md') {
        sendPrecomputed(res, agentSkillMdResp);
        return;
      }
      if (pathname === '/.well-known/search') {
        const u = getParsedUrl();
        const q = (u.searchParams.get('q') ?? '').trim().toLowerCase();
        const medium = (u.searchParams.get('medium') ?? '').trim().toLowerCase();
        const cacheKey = `${medium}\0${q}`;
        let resp = validatorLruGet(searchCache, cacheKey);
        if (!resp) {
          const results: typeof searchIndex[number]['result'][] = [];
          for (let i = 0; i < searchIndex.length; i += 1) {
            const entry = searchIndex[i];
            if (medium && entry.mediumLower !== medium) continue;
            if (
              !q || entry.skuLower.includes(q) || entry.titleLower.includes(q) || entry.titleEsLower.includes(q) || entry.promptLower.includes(q)
              || entry.mediumLower.includes(q)
            ) { results.push(entry.result); }
          }
          resp = makeStaticJson({ query: q, medium: medium || null, total: results.length, results, });
          validatorLruSet(searchCache, cacheKey, resp, SEARCH_CACHE_MAX_ENTRIES);
        }
        sendPrecomputed(res, resp);
        return;
      }
      if (pathname === '/mcp/server-card') {
        sendPrecomputed(res, mcpServerCardResp);
        return;
      }
      if (pathname === '/sitemap.xml') {
        sendPrecomputed(res, sitemapResp);
        return;
      }
      if (pathname === '/.well-known/acp-catalog.json') {
        sendPrecomputed(res, acpCatalogResp);
        return;
      }
    }
    if (req.method === 'POST' && pathname === '/a2a/v1') {
      try {
        await readRawBody(req);
      } catch (err) {
        if ((err as { code?: string })?.code === 'payload_too_large') {
          sendJson(res, 413, { error: 'payload_too_large' });
          return;
        }
        sendJson(res, 400, { error: 'invalid_body' });
        return;
      }
      sendJson(res, 200, {
        status: 'ok',
        agent: 'k1ln.dev',
        certifiedCount: certified.length,
        mcpEndpoint: `${canonicalOrigin}/mcp`,
        checkoutReady: printAssetsReady,
      });
      return;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/webhooks/')) {
      const sandbox = options.sandbox;
      const railName = pathname.slice('/api/webhooks/'.length);
      if (!sandbox || !['stripe', 'printful', 'printify'].includes(railName)) {
        sendJson(res, 404, { error: 'webhook_not_configured', rail: railName });
        return;
      }
      let raw: string;
      try {
        raw = await readRawBody(req);
      } catch (err) {
        if ((err as { code?: string })?.code === 'payload_too_large') {
          sendJson(res, 413, { error: 'payload_too_large' });
          return;
        }
        sendJson(res, 400, { error: 'invalid_json' });
        return;
      }
      const secret = sandbox.webhookSecrets[railName as 'stripe' | 'printful' | 'printify'];
      const signature = String(req.headers['x-webhook-signature'] ?? '');
      if (!verifyWebhookSignature(secret, raw, signature)) {
        sendJson(res, 401, { error: 'invalid_signature' });
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw || '{}');
      } catch {
        sendJson(res, 400, { error: 'invalid_json' });
        return;
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        sendJson(res, 400, { error: 'invalid_json' });
        return;
      }
      const event = parsed as Record<string, unknown>;
      const outcome = railName === 'stripe'
        ? await handleStripeSandboxEventAsync(sandbox.ledger, event)
        : railName === 'printful'
          ? await handlePrintfulSandboxEventAsync(sandbox.ledger, event)
          : await handlePrintifySandboxEventAsync(sandbox.ledger, event, sandbox.rails.printify.providerId ?? '');
      sendJson(res, outcome.ok ? 200 : 422, outcome);
      return;
    }
    if (req.method === 'POST' && pathname === '/mcp') {
      let parsedBody: unknown;
      try {
        parsedBody = await readJsonBody(req);
      } catch (err) {
        if ((err as { code?: string })?.code === 'payload_too_large') {
          sendJson(res, 413, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Payload too large' } });
          return;
        }
        sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } });
        return;
      }
      if (parsedBody === null || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
        sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } });
        return;
      }
      const body = parsedBody as Record<string, unknown>;
      const id = body.id ?? null;
      const method = String(body.method ?? '');
      if (method === 'notifications/initialized') {
        res.writeHead(204, { ...BASE_SECURITY_HEADERS });
        res.end();
        return;
      }
      if (method === 'ping') {
        sendJson(res, 200, { jsonrpc: '2.0', id, result: {} });
        return;
      }
      if (method === 'initialize') {
        sendJson(res, 200, { jsonrpc: '2.0', id, result: { protocolVersion: '2025-03-26', serverInfo: { name: 'k1ln-shop-mcp', version: '1.0.0' }, capabilities: { tools: {} }, }, });
        return;
      }
      if (method === 'tools/list') {
        sendJson(res, 200, { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } });
        return;
      }
      if (method === 'tools/call') {
        const params = (body.params ?? {}) as { name?: string; arguments?: Record<string, unknown> };
        const toolName = String(params.name ?? '');
        const args = params.arguments ?? {};
        if (toolName === 'kiln_list_catalog') {
          const med = typeof args.medium === 'string' ? args.medium.toLowerCase() : null;
          const maxPrice = typeof args.maxPriceCents === 'number' ? args.maxPriceCents : Infinity;
          const filtered = certified.filter((e) => (!med || e.medium.toLowerCase() === med) && e.singlePriceCents <= maxPrice);
          sendJson(res, 200, {
            jsonrpc: '2.0',
            id,
            result: { content: [{ type: 'text', text: JSON.stringify(filtered.map((e) => ({ sku: e.sku, title: e.title, medium: e.medium, singlePriceCents: e.singlePriceCents }))) }], },
          });
          return;
        }
        if (toolName === 'kiln_inspect_edition') {
          const sku = String(args.sku ?? '');
          const ed = bySku.get(sku);
          if (!ed) {
            sendJson(res, 200, { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: `Unknown SKU: ${sku}` }] } });
            return;
          }
          sendJson(res, 200, { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(ed) }] }, });
          return;
        }
        if (toolName === 'kiln_build_pack') {
          const skus = Array.isArray(args.skus) ? args.skus.map(String) : [];
          if (skus.length > MAX_PACK_SKUS) {
            sendJson(res, 200, { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: `Pack exceeds max size (${MAX_PACK_SKUS})` }] } });
            return;
          }
          const unknown = skus.find((s) => !bySku.has(s));
          if (unknown) {
            sendJson(res, 200, { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: `Uncertified or unknown SKU: ${unknown}` }] } });
            return;
          }
          const pricing = buildPackPricing(skus);
          sendJson(res, 200, { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(pricing) }] } });
          return;
        }
        if (toolName === 'kiln_create_acp_checkout') {
          const skus = Array.isArray(args.skus) ? args.skus.map(String) : [];
          if (skus.length > MAX_PACK_SKUS) {
            sendJson(res, 200, { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: `Pack exceeds max size (${MAX_PACK_SKUS})` }] } });
            return;
          }
          const pricing = buildPackPricing(skus);
          if (!pricing.economics?.approved) {
            sendJson(res, 200, {
              jsonrpc: '2.0',
              id,
              result: { isError: true, content: [{ type: 'text', text: `Margin gate blocked checkout: ${pricing.economics?.reasons.join(', ')}` }] },
            });
            return;
          }
          const unknown = skus.find((s) => !bySku.has(s));
          if (unknown) {
            sendJson(res, 200, { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: `Uncertified or unknown SKU: ${unknown}` }] } });
            return;
          }
          if (!printAssetsReady) {
            const sandbox = options.sandbox;
            if (!sandbox) {
              sendJson(res, 503, { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: 'Checkout fail-closed: PRINT_ASSETS_READY is not armed (live POD/Stripe keys required).' }], }, });
              return;
            }
            const rail = skus.length >= 3 ? sandbox.rails.printify : sandbox.rails.printful;
            const submitted = rail.submitOrder({ skus, totalCents: pricing.totalCents, shippingCents: pricing.shippingCents, });
            if (!submitted.ok) {
              sendJson(res, 200, {
                jsonrpc: '2.0',
                id,
                result: { isError: true, content: [{ type: 'text', text: `Sandbox rail rejected order: ${submitted.error}` }] },
              });
              return;
            }
            const lookupToken = generateLookupToken();
            const order: PodOrder = {
              orderId: submitted.orderId!,
              rail: rail.rail,
              ...(rail.providerId ? { providerId: rail.providerId } : {}),
              skus,
              status: 'pending_payment',
              totalCents: pricing.totalCents,
              shippingCents: pricing.shippingCents,
              marginApproved: true,
              sandbox: true,
              lookupToken,
              events: [{ at: new Date().toISOString(), type: 'sandbox.order.created', detail: `rail:${rail.rail}` }],
            };
            await sandbox.ledger.create(order);
            sendJson(res, 200, {
              jsonrpc: '2.0',
              id,
              result: {
                content: [{
                  type: 'text',
                  text: JSON.stringify({
                    protocol: 'stripe-acp/2026',
                    status: 'sandbox_session_ready',
                    sandbox: true,
                    orderId: order.orderId,
                    lookupToken,
                    rail: rail.rail,
                    skus,
                    totalCents: pricing.totalCents,
                    marginApproved: true,
                    paymentUrl: `https://checkout.stripe.test/pay/${order.orderId}`,
                  }),
                }],
              },
            });
            return;
          }
          sendJson(res, 200, {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify({ protocol: 'stripe-acp/2026', status: 'session_envelope_ready', skus, totalCents: pricing.totalCents, marginApproved: true, }), }],
            },
          });
          return;
        }
        if (toolName === 'kiln_track_order') {
          const orderId = String(args.orderId ?? '');
          const lookupToken = typeof args.lookupToken === 'string' ? args.lookupToken : '';
          const order = activeLedger ? await activeLedger.get(orderId) : undefined;
          if (!order || !tokensEqual(order.lookupToken, lookupToken)) {
            sendJson(res, 200, { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: 'Order not found' }] } });
            return;
          }
          const { lookupToken: _hidden, ...publicOrder } = order;
          void _hidden;
          sendJson(res, 200, { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(publicOrder) }] } });
          return;
        }
        if (toolName === 'kiln_commission_sticker') {
          const proof = typeof args.paymentProof === 'string' ? args.paymentProof : String(req.headers['x-payment-proof'] ?? '');
          if (!proof) {
            const msg = 'HTTP 402 Payment Required: attach $0.50 x402/MPP compute deposit to dispatch custom S1NTR sticker generation.';
            sendJson(res, 402, { jsonrpc: '2.0', id, error: { code: -32002, message: msg }, status: 402, protocol: 'x402', amountCents: 50, currency: 'USD', creditTowardPackCents: 50, message: msg, });
            return;
          }
          if (!options.verifyPaymentProof) {
            sendJson(res, 501, { jsonrpc: '2.0', id, error: 'PAYMENT_VERIFIER_UNCONFIGURED', message: 'x402 payment verifier is not configured; refusing unverified proof.' });
            return;
          }
          const verified = await options.verifyPaymentProof(proof, {
            prompt: String(args.prompt ?? ''),
            medium: String(args.medium ?? 'svg'),
            headers: req.headers,
          });
          if (!verified?.valid) {
            sendJson(res, 402, {
              jsonrpc: '2.0',
              id,
              error: 'PAYMENT_PROOF_INVALID',
              reason: verified?.reason ?? 'invalid_payment_proof',
              status: 402,
              protocol: 'x402',
            });
            return;
          }
          sendJson(res, 200, {
            jsonrpc: '2.0',
            id,
            result: { content: [{ type: 'text', text: JSON.stringify({ status: 'accepted', receiptId: verified.receiptId ?? null, prompt: String(args.prompt ?? ''), medium: String(args.medium ?? 'svg') }) }], },
          });
          return;
        }
      }
      sendJson(res, 404, { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
      return;
    }
    sendJson(res, 404, { error: 'not_found', path: pathname });
  };
}
