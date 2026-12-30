import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { certifyStickerEdition } from '../../src/kiln/StickerPrepress.js';
import type { StickerEditionInput } from '../../src/kiln/StickerPrepress.js';
import { createKilnRequestHandler } from '../../src/kiln/KilnStoreServer.js';
import {
  createFakePrintfulRail,
  createFakePrintifyRail,
  createMemoryOrderLedger,
  signWebhookPayload,
  type OrderLedger,
} from '../../src/kiln/PodSandbox.js';

const PHYSICS = { width: 1024, height: 1024, dpi: 300, activeRatio: 0.4, borderInkRatio: 0.0, bleedMm: 3.175 } as const;

function edition(sku: string, overrides: Partial<StickerEditionInput> = {}): StickerEditionInput {
  return {
    sku,
    slug: sku.toLowerCase(),
    title: `${sku} Emblem`,
    titleEs: 'Emblema',
    medium: 'svg',
    prompt: 'sandbox emblem',
    sourceCode: '<svg/>',
    previewSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="9" height="9"/></svg>',
    seedIds: ['seed-x'],
    originModel: 'sandbox',
    physics: { ...PHYSICS },
    ...overrides,
  };
}

const EDITIONS = ['K1LN-S1', 'K1LN-S2', 'K1LN-S3'].map((sku) => certifyStickerEdition(edition(sku)));
const SECRETS = { stripe: 'test-secret-stripe', printful: 'test-secret-printful', printify: 'test-secret-printify' };
const PINNED_PROVIDER = 'printify-provider-77';

describe('k1ln.dev M2 sandbox fulfillment E2E (fake rails, local ledger)', () => {
  let server: http.Server;
  let port = 0;
  let ledger: OrderLedger;

  beforeAll(async () => {
    ledger = createMemoryOrderLedger();
    const handler = createKilnRequestHandler({
      editions: EDITIONS,
      printAssetsReady: false,
      sandbox: {
        ledger,
        rails: {
          printful: createFakePrintfulRail({ stock: { 'K1LN-S1': 50 } }),
          printify: createFakePrintifyRail({
            pinnedProviderId: PINNED_PROVIDER,
            stock: { 'K1LN-S1': 25, 'K1LN-S2': 25, 'K1LN-S3': 25 },
          }),
        },
        webhookSecrets: SECRETS,
      },
    });
    server = http.createServer((req, res) => {
      void handler(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as { port: number }).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const url = (p: string) => `http://127.0.0.1:${port}${p}`;

  async function mcpCall(name: string, args: Record<string, unknown>) {
    const res = await fetch(url('/mcp'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    return { status: res.status, body: await res.json() as Record<string, unknown> };
  }

  async function webhook(rail: 'stripe' | 'printful' | 'printify', event: Record<string, unknown>, secret = SECRETS[rail]) {
    const raw = JSON.stringify(event);
    const res = await fetch(url(`/api/webhooks/${rail}`), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-webhook-signature': signWebhookPayload(secret, raw) },
      body: raw,
    });
    return { status: res.status, body: await res.json() as Record<string, unknown> };
  }

  it('runs the full order lifecycle with zero errors: checkout -> payment -> production -> shipment -> tracking', async () => {
    // 1. Sandbox checkout on the Printify rail (3 SKUs) with the margin gate passing.
    const checkout = await mcpCall('kiln_create_acp_checkout', { skus: ['K1LN-S1', 'K1LN-S2', 'K1LN-S3'] });
    expect(checkout.status).toBe(200);
    const envelope = JSON.parse(((checkout.body.result as { content: { text: string }[] }).content[0]).text) as Record<string, unknown>;
    expect(envelope.sandbox).toBe(true);
    expect(envelope.status).toBe('sandbox_session_ready');
    expect(envelope.rail).toBe('printify');
    expect(envelope.marginApproved).toBe(true);
    expect(String(envelope.paymentUrl)).toContain('https://checkout.stripe.test/pay/');
    const orderId = String(envelope.orderId);
    const lookupToken = String(envelope.lookupToken);
    expect(orderId).toMatch(/^py_fake_\d{4}$/);
    expect(lookupToken).toMatch(/^[0-9a-f]{32}$/);

    // 2. Track without/wrong token fails identically to missing order (no IDOR).
    const noToken = await mcpCall('kiln_track_order', { orderId });
    expect(((noToken.body.result as { content: { text: string }[] }).content[0]).text).toBe('Order not found');
    const wrongToken = await mcpCall('kiln_track_order', { orderId, lookupToken: '0'.repeat(32) });
    expect(((wrongToken.body.result as { content: { text: string }[] }).content[0]).text).toBe('Order not found');

    // Track before payment with valid lookupToken: pending (and token omitted from response).
    const trackBefore = await mcpCall('kiln_track_order', { orderId, lookupToken });
    const before = JSON.parse(((trackBefore.body.result as { content: { text: string }[] }).content[0]).text) as { status: string; lookupToken?: string };
    expect(before.status).toBe('pending_payment');
    expect('lookupToken' in before).toBe(false);

    // 3. Bad webhook signature is refused.
    const badSig = await webhook('stripe', { type: 'checkout.session.completed', data: { object: { metadata: { orderId } } } }, 'wrong-test-secret');
    expect(badSig.status).toBe(401);
    expect(badSig.body.error).toBe('invalid_signature');

    // 3b. JSON null webhook payload returns 400 cleanly.
    const nullRaw = 'null';
    const nullRes = await fetch(url('/api/webhooks/stripe'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-webhook-signature': signWebhookPayload(SECRETS.stripe, nullRaw) },
      body: nullRaw,
    });
    expect(nullRes.status).toBe(400);

    // 4. Stripe test webhook marks the order paid; duplicate event.id is rejected.
    const paid = await webhook('stripe', { id: 'evt_pay_1', type: 'checkout.session.completed', data: { object: { metadata: { orderId } } } });
    expect(paid.status).toBe(200);
    expect((paid.body.order as { status: string }).status).toBe('paid');
    const replay = await webhook('stripe', { id: 'evt_pay_1', type: 'checkout.session.completed', data: { object: { metadata: { orderId } } } });
    expect(replay.status).toBe(422);
    expect(replay.body.error).toBe('duplicate_event:evt_pay_1');

    // 5. Provider drift on the Printify rail is rejected.
    const drift = await webhook('printify', { type: 'order:shipment-created', providerId: 'other-provider', data: { orderId } });
    expect(drift.status).toBe(422);
    expect(String(drift.body.error)).toBe('provider_drift:other-provider');

    // 6. Pinned-provider shipment advances the order with tracking.
    const shipped = await webhook('printify', {
      type: 'order:shipment-created',
      providerId: PINNED_PROVIDER,
      data: { orderId, tracking: 'PYTRACK123', carrier: 'usps' },
    });
    expect(shipped.status).toBe(200);
    expect((shipped.body.order as { status: string }).status).toBe('shipped');

    // 7. kiln_track_order reports the final state with tracking and full event chain.
    const trackAfter = await mcpCall('kiln_track_order', { orderId, lookupToken });
    const after = JSON.parse(((trackAfter.body.result as { content: { text: string }[] }).content[0]).text) as {
      status: string; trackingCode: string; carrier: string; events: { type: string }[];
    };
    expect(after.status).toBe('shipped');
    expect(after.trackingCode).toBe('PYTRACK123');
    expect(after.carrier).toBe('usps');
    expect(after.events.map((e) => e.type)).toEqual([
      'sandbox.order.created',
      'stripe.checkout.session.completed',
      'order:shipment-created',
    ]);

    // The ledger (D1 stand-in) persisted exactly one order, and every webhook above that was
    // well-formed returned ok — zero processing errors.
    expect(ledger.list().length).toBe(1);
  });

  it('keeps the margin circuit-breaker and stock probe fail-closed in sandbox mode', async () => {
    const ordersBefore = ledger.list().length;

    // Two-pack: margin below floor -> blocked before any order is created.
    const twoPack = await mcpCall('kiln_create_acp_checkout', { skus: ['K1LN-S1', 'K1LN-S2'] });
    expect(twoPack.status).toBe(200);
    const twoBody = ((twoPack.body.result as { content: { text: string }[] }).content[0]).text;
    expect(twoBody).toContain('Margin gate blocked checkout');

    // Single SKU out of stock on the Printful rail -> rail rejection, no order.
    const oos = await mcpCall('kiln_create_acp_checkout', { skus: ['K1LN-S2'] });
    const oosBody = ((oos.body.result as { content: { text: string }[] }).content[0]).text;
    expect(oosBody).toContain('Sandbox rail rejected order: out_of_stock:K1LN-S2');

    // Unknown SKU -> certification gate.
    const unknown = await mcpCall('kiln_create_acp_checkout', { skus: ['K1LN-NOPE'] });
    const unknownBody = ((unknown.body.result as { content: { text: string }[] }).content[0]).text;
    expect(unknownBody).toBe('Uncertified or unknown SKU: K1LN-NOPE');

    // Unknown order tracking -> clean generic error.
    const noOrder = await mcpCall('kiln_track_order', { orderId: 'pf_fake_9999', lookupToken: '0'.repeat(32) });
    const noOrderBody = ((noOrder.body.result as { content: { text: string }[] }).content[0]).text;
    expect(noOrderBody).toBe('Order not found');

    // Nothing leaked into the ledger from the rejected attempts.
    expect(ledger.list().length).toBe(ordersBefore);
  });

  it('lists kiln_track_order in the MCP tool catalog', async () => {
    const res = await fetch(url('/mcp'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/list' }),
    });
    const body = await res.json() as { result: { tools: { name: string }[] } };
    const names = body.result.tools.map((t) => t.name);
    for (const tool of ['kiln_list_catalog', 'kiln_inspect_edition', 'kiln_build_pack', 'kiln_create_acp_checkout', 'kiln_track_order', 'kiln_commission_sticker']) {
      expect(names).toContain(tool);
    }
  });
});
