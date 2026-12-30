import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { certifyStickerEdition } from '../../src/kiln/StickerPrepress.js';
import { createKilnRequestHandler } from '../../src/kiln/KilnStoreServer.js';
import {
  createFakePrintfulRail,
  createFakePrintifyRail,
  createMemoryOrderLedger,
  handlePrintfulSandboxEvent,
  handleStripeSandboxEvent,
} from '../../src/kiln/PodSandbox.js';

const VALID_EDITION = certifyStickerEdition({
  sku: 'K1LN-ORG-1',
  slug: 'kiln-organ-crest',
  title: 'Kiln Organ Crest',
  titleEs: 'Emblema Organo Kiln',
  medium: 'svg',
  prompt: 'geometric ceramic kiln emblem',
  sourceCode: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="30" fill="#c44a27"/></svg>',
  previewSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="30" fill="#c44a27"/></svg>',
  seedIds: ['seed-organ-1'],
  originModel: 'local-organ-test',
  physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.42, borderInkRatio: 0.0, bleedMm: 3.175 },
});

const QUARANTINED_EDITION = certifyStickerEdition({
  sku: 'K1LN-ORG-Q',
  slug: 'quarantined-crest',
  title: 'FACTORY MUST GROW',
  titleEs: 'Cuarentena',
  medium: 'svg',
  slogan: 'FACTORY MUST GROW',
  prompt: 'blocked trademark slogan',
  sourceCode: '// blocked',
  previewSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><script>alert(1)</script></svg>',
  seedIds: [],
  originModel: 'local-organ-test',
  physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.42, borderInkRatio: 0.0, bleedMm: 3.175 },
});

describe('kiln organ: public self-contained prepress, storefront, and sandbox fulfillment', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const handler = createKilnRequestHandler({ editions: [VALID_EDITION, QUARANTINED_EDITION], printAssetsReady: false });
    server = http.createServer((req, res) => { void handler(req, res); });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('certifies valid SVG prepress, serves catalog and WebMCP manifest, and processes an idempotent sandbox order', async () => {
    expect(VALID_EDITION.cert.approved).toBe(true);
    expect(VALID_EDITION.cert.bleedMm).toBe(3.175);
    expect(VALID_EDITION.cert.packetSha256).toMatch(/^[0-9a-f]{64}$/);

    const catalogRes = await fetch(`${baseUrl}/api/catalog`);
    expect(catalogRes.status).toBe(200);
    const catalog = await catalogRes.json() as { editions: Array<{ sku: string }> };
    expect(catalog.editions.map((e) => e.sku)).toEqual(['K1LN-ORG-1']);

    const webmcpRes = await fetch(`${baseUrl}/.well-known/webmcp.json`);
    expect(webmcpRes.status).toBe(200);
    const webmcp = await webmcpRes.json() as { actions?: Array<{ name: string }> };
    expect(webmcp.actions?.some((a) => a.name === 'openCheckout')).toBe(true);

    const ledger = createMemoryOrderLedger();
    const printful = createFakePrintfulRail({ stock: { 'K1LN-ORG-1': 5 } });
    const printify = createFakePrintifyRail({ stock: { 'K1LN-ORG-1': 5 }, pinnedProviderId: 'provider-1' });
    expect(printify.probeStock('K1LN-ORG-1')).toBe(5);
    const railOrder = printful.submitOrder({ skus: ['K1LN-ORG-1'], totalCents: 1600, shippingCents: 399 });
    expect(railOrder.ok).toBe(true);
    expect(printful.probeStock('K1LN-ORG-1')).toBe(4);

    ledger.create({
      orderId: railOrder.orderId!,
      rail: 'printful-v2',
      skus: ['K1LN-ORG-1'],
      status: 'pending_payment',
      totalCents: 1600,
      shippingCents: 399,
      marginApproved: true,
      sandbox: true,
      events: [],
    });

    const stripeEvt = { id: 'evt_stripe_1', type: 'checkout.session.completed', data: { object: { metadata: { orderId: railOrder.orderId! } } } };
    expect(handleStripeSandboxEvent(ledger, stripeEvt)).toMatchObject({ ok: true, order: { status: 'paid' } });
    expect(handleStripeSandboxEvent(ledger, stripeEvt)).toMatchObject({ ok: false, error: 'duplicate_event:evt_stripe_1' });

    const prodEvt = { id: 'evt_pf_1', type: 'order.in_production', data: { orderId: railOrder.orderId! } };
    expect(handlePrintfulSandboxEvent(ledger, prodEvt)).toMatchObject({ ok: true, order: { status: 'in_production' } });
    expect(handlePrintfulSandboxEvent(ledger, prodEvt)).toMatchObject({ ok: false, error: 'duplicate_event:evt_pf_1' });
  });

  it('quarantines unsafe/IP-blocked editions and blocks invalid transitions and missing stock', () => {
    expect(QUARANTINED_EDITION.ipVerdict.approved).toBe(false);
    expect(QUARANTINED_EDITION.cert.approved).toBe(false);
    expect(QUARANTINED_EDITION.cert.errors.length).toBeGreaterThanOrEqual(1);

    const ledger = createMemoryOrderLedger();
    expect(handleStripeSandboxEvent(ledger, { id: 'evt_missing', type: 'checkout.session.completed', data: { orderId: 'nonexistent' } }))
      .toMatchObject({ ok: false, error: 'unknown_order:nonexistent' });

    const emptyRail = createFakePrintfulRail({ stock: {} });
    expect(emptyRail.submitOrder({ skus: ['K1LN-ORG-1'], totalCents: 1600, shippingCents: 399 }))
      .toMatchObject({ ok: false, error: 'out_of_stock:K1LN-ORG-1' });
  });
});
