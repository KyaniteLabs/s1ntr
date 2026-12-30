import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { AsyncLock } from '../utils/AsyncLock.js';
import { LEDGER_LOCK_TARGET, LEDGER_RESTORE_ORDER, ORDER_ROW_VERSION, SQLITE_TX_RUNNER } from './D1OrderLedger.js';
export type PodRailId = 'printful-v2' | 'printify';
export type PodOrderStatus = | 'pending_payment' | 'paid' | 'in_production' | 'shipped' | 'delivered' | 'failed' | 'canceled';
export interface PodOrderEvent { at: string; type: string; detail?: string; }
export interface PodOrder {
  orderId: string;
  rail: PodRailId;
  providerId?: string;
  skus: string[];
  status: PodOrderStatus;
  totalCents: number;
  shippingCents: number;
  marginApproved: boolean;
  sandbox: boolean;
  lookupToken?: string;
  trackingCode?: string;
  carrier?: string;
  events: PodOrderEvent[];
}
export interface OrderLedger {
  create(order: PodOrder): PodOrder;
  get(orderId: string): PodOrder | undefined;
  update(orderId: string, patch: Partial<PodOrder>, event?: PodOrderEvent, expectedStatuses?: readonly PodOrderStatus[]): PodOrder | undefined;
  list(): PodOrder[];
  hasSeenEvent?(eventId: string, rail?: string): boolean;
  markEventSeen?(eventId: string, orderId?: string, rail?: string): void;
}
function cloneOrder(order: PodOrder): PodOrder { return { ...order, skus: [...order.skus], events: order.events.map((e) => ({ ...e })) }; }
export function createMemoryOrderLedger(): OrderLedger {
  const orders = new Map<string, PodOrder>();
  return {
    create(order) {
      const stored = cloneOrder(order);
      orders.set(stored.orderId, stored);
      return cloneOrder(stored);
    },
    get(orderId) {
      const found = orders.get(orderId);
      return found ? cloneOrder(found) : undefined;
    },
    update(orderId, patch, event, expectedStatuses) {
      const found = orders.get(orderId);
      if (!found) return undefined;
      if (expectedStatuses && !expectedStatuses.includes(found.status)) {
        throw new Error(`invalid_transition:${found.status}->${patch.status ?? found.status}`);
      }
      const next: PodOrder = { ...found, ...patch, skus: patch.skus ? [...patch.skus] : [...found.skus], events: event ? [...found.events, { ...event }] : [...found.events], };
      orders.set(orderId, next);
      return cloneOrder(next);
    },
    list() { return [...orders.values()].map(cloneOrder); },
  };
}
export interface FakeRailOptions { stock: Record<string, number>; pinnedProviderId?: string; }
export interface FakeRailOrderResult { ok: boolean; orderId?: string; error?: string; }
export interface FakePodRail {
  rail: PodRailId;
  providerId?: string;
  probeStock(sku: string): number;
  submitOrder(input: { skus: string[]; totalCents: number; shippingCents: number }): FakeRailOrderResult;
}
function makeOrderIdGenerator(prefix: string): () => string {
  let counter = 0;
  return () => {
    counter += 1;
    return `${prefix}_fake_${String(counter).padStart(4, '0')}`;
  };
}
export function generateLookupToken(): string { return randomBytes(16).toString('hex'); }
function getStock(stock: Record<string, number>, sku: string): number { return Object.hasOwn(stock, sku) && Number.isFinite(stock[sku]) ? stock[sku] : 0; }
function reserveStock(stock: Record<string, number>, skus: readonly string[]): FakeRailOrderResult | null {
  const needed = new Map<string, number>();
  for (const sku of skus) { needed.set(sku, (needed.get(sku) ?? 0) + 1); }
  const missing: string[] = [];
  for (const [sku, qty] of needed) {
    if (getStock(stock, sku) < qty) missing.push(sku);
  }
  if (missing.length > 0) {
    return { ok: false, error: `out_of_stock:${missing.join(',')}` };
  }
  for (const [sku, qty] of needed) { stock[sku] = getStock(stock, sku) - qty; }
  return null;
}
export function createFakePrintfulRail(options: FakeRailOptions): FakePodRail {
  const nextId = makeOrderIdGenerator('pf');
  return {
    rail: 'printful-v2',
    probeStock(sku) { return getStock(options.stock, sku); },
    submitOrder(input) {
      const failure = reserveStock(options.stock, input.skus);
      if (failure) return failure;
      return { ok: true, orderId: nextId() };
    },
  };
}
export function createFakePrintifyRail(options: FakeRailOptions & { pinnedProviderId: string }): FakePodRail {
  const nextId = makeOrderIdGenerator('py');
  return {
    rail: 'printify',
    providerId: options.pinnedProviderId,
    probeStock(sku) { return getStock(options.stock, sku); },
    submitOrder(input) {
      const failure = reserveStock(options.stock, input.skus);
      if (failure) return failure;
      return { ok: true, orderId: nextId() };
    },
  };
}
export function signWebhookPayload(secret: string, payload: string): string { return createHmac('sha256', secret).update(payload, 'utf8').digest('hex'); }
export function verifyWebhookSignature(secret: string, payload: string, signature: string): boolean {
  if (typeof secret !== 'string' || secret.length === 0) return false;
  if (!/^[0-9a-f]{64}$/.test(signature)) return false;
  const expected = Buffer.from(signWebhookPayload(secret, payload), 'utf8');
  const given = Buffer.from(signature, 'utf8');
  return expected.length === given.length && timingSafeEqual(expected, given);
}
export interface WebhookOutcome { ok: boolean; error?: string; order?: PodOrder; }
export type AnyOrderLedger = OrderLedger | import('./D1OrderLedger.js').AsyncOrderLedger;
const seenEventIdsByLedger = new WeakMap<object, Set<string>>();
const ledgerLocks = new WeakMap<object, AsyncLock>();
type LedgerWithSymbols = AnyOrderLedger & {
  [LEDGER_LOCK_TARGET]?: object;
  [SQLITE_TX_RUNNER]?: <T extends { ok: boolean }>(fn: () => T) => T;
  [LEDGER_RESTORE_ORDER]?: (prior: PodOrder, expectedUpdatedAt?: string) => unknown;
};
function ledgerLockKey(ledger: AnyOrderLedger): object {
  return (ledger as LedgerWithSymbols)[LEDGER_LOCK_TARGET] ?? ledger;
}
function getLedgerLock(ledger: AnyOrderLedger): AsyncLock {
  const key = ledgerLockKey(ledger);
  let lock = ledgerLocks.get(key);
  if (!lock) {
    lock = new AsyncLock();
    ledgerLocks.set(key, lock);
  }
  return lock;
}
function getSeenEventIds(ledger: AnyOrderLedger): Set<string> {
  const key = ledgerLockKey(ledger);
  let seen = seenEventIdsByLedger.get(key);
  if (!seen) {
    seen = new Set<string>();
    seenEventIdsByLedger.set(key, seen);
  }
  return seen;
}
function isPlainRecord(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function eventId(event: Record<string, unknown>): string { return typeof event.id === 'string' ? event.id : ''; }
function eventType(event: Record<string, unknown>): string { return typeof event.type === 'string' ? event.type : ''; }
function eventOrderId(event: Record<string, unknown>): string {
  const data = isPlainRecord(event.data) ? event.data : {};
  const obj = isPlainRecord(data.object) ? data.object : {};
  const metadata = isPlainRecord(obj.metadata) ? obj.metadata : {};
  return String(metadata.orderId ?? data.orderId ?? event.orderId ?? '');
}
function hasSeenEvent(ledger: OrderLedger, id: string, rail: string): boolean {
  if (!id) return false;
  if (typeof ledger.hasSeenEvent === 'function') {
    return ledger.hasSeenEvent(id, rail);
  }
  return getSeenEventIds(ledger).has(`${rail}:${id}`);
}
function markEventSeen(ledger: OrderLedger, id: string, orderId: string, rail: string): void {
  if (!id) return;
  if (typeof ledger.markEventSeen === 'function') {
    ledger.markEventSeen(id, orderId, rail);
    return;
  }
  getSeenEventIds(ledger).add(`${rail}:${id}`);
}
function runSyncTx(ledger: OrderLedger, fn: () => WebhookOutcome): WebhookOutcome {
  const tx = (ledger as LedgerWithSymbols)[SQLITE_TX_RUNNER];
  return tx ? tx(fn) : fn();
}
async function hasSeenEventAsync(ledger: AnyOrderLedger, id: string, rail: string): Promise<boolean> {
  if (!id) return false;
  if (typeof ledger.hasSeenEvent === 'function') {
    return Boolean(await ledger.hasSeenEvent(id, rail));
  }
  return getSeenEventIds(ledger).has(`${rail}:${id}`);
}
async function markEventSeenAsync(
  ledger: AnyOrderLedger,
  id: string,
  orderId: string,
  rail: string,
  priorOrder: PodOrder,
  committedOrder?: PodOrder,
): Promise<void> {
  if (!id) return;
  try {
    if (typeof ledger.markEventSeen === 'function') await ledger.markEventSeen(id, orderId, rail);
    else getSeenEventIds(ledger).add(`${rail}:${id}`);
  } catch (err) {
    const restore = (ledger as LedgerWithSymbols)[LEDGER_RESTORE_ORDER];
    if (typeof restore === 'function') {
      const expectedUpdatedAt = committedOrder
        ? (committedOrder as PodOrder & { [ORDER_ROW_VERSION]?: string })[ORDER_ROW_VERSION]
        : undefined;
      await restore(priorOrder, expectedUpdatedAt);
    }
    throw err;
  }
}
export function handleStripeSandboxEvent(ledger: OrderLedger, event: Record<string, unknown>): WebhookOutcome {
  if (!isPlainRecord(event)) return { ok: false, error: 'invalid_event' };
  const rail = 'stripe';
  return runSyncTx(ledger, () => {
    const id = eventId(event);
    if (hasSeenEvent(ledger, id, rail)) return { ok: false, error: `duplicate_event:${id}` };
    if (eventType(event) !== 'checkout.session.completed') {
      return { ok: false, error: `unsupported_event:${eventType(event) || 'missing'}` };
    }
    const orderId = eventOrderId(event);
    const order = ledger.get(orderId);
    if (!order) return { ok: false, error: `unknown_order:${orderId}` };
    if (order.status !== 'pending_payment') {
      return { ok: false, error: `invalid_transition:${order.status}->paid` };
    }
    let updated: PodOrder | undefined;
    try {
      updated = ledger.update(orderId, { status: 'paid' }, { at: new Date().toISOString(), type: 'stripe.checkout.session.completed' }, ['pending_payment']);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('invalid_transition:')) return { ok: false, error: msg };
      throw err;
    }
    if (!updated) return { ok: false, error: `unknown_order:${orderId}` };
    markEventSeen(ledger, id, orderId, rail);
    return { ok: true, order: updated };
  });
}
export function handlePrintfulSandboxEvent(ledger: OrderLedger, event: Record<string, unknown>): WebhookOutcome {
  if (!isPlainRecord(event)) return { ok: false, error: 'invalid_event' };
  const rail = 'printful-v2';
  return runSyncTx(ledger, () => {
    const id = eventId(event);
    if (hasSeenEvent(ledger, id, rail)) return { ok: false, error: `duplicate_event:${id}` };
    const type = eventType(event);
    const orderId = eventOrderId(event);
    const order = ledger.get(orderId);
    if (!order) return { ok: false, error: `unknown_order:${orderId}` };
    if (order.rail !== 'printful-v2') {
      return { ok: false, error: `rail_mismatch:${order.rail}` };
    }
    const data = isPlainRecord(event.data) ? event.data : {};
    const shipment = isPlainRecord(data.shipment) ? data.shipment : {};
    if (type === 'order.in_production' || type === 'package_in_production') {
      if (order.status !== 'paid') {
        return { ok: false, error: `invalid_transition:${order.status}->in_production` };
      }
      let updated: PodOrder | undefined;
      try {
        updated = ledger.update(orderId, { status: 'in_production' }, { at: new Date().toISOString(), type }, ['paid']);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.startsWith('invalid_transition:')) return { ok: false, error: msg };
        throw err;
      }
      if (!updated) return { ok: false, error: `unknown_order:${orderId}` };
      markEventSeen(ledger, id, orderId, rail);
      return { ok: true, order: updated };
    }
    if (type === 'order.shipped' || type === 'package_shipped') {
      if (order.status !== 'paid' && order.status !== 'in_production') {
        return { ok: false, error: `invalid_transition:${order.status}->shipped` };
      }
      let updated: PodOrder | undefined;
      try {
        updated = ledger.update(orderId, {
          status: 'shipped',
          ...(typeof shipment.tracking_code === 'string' ? { trackingCode: shipment.tracking_code } : {}),
          ...(typeof shipment.carrier === 'string' ? { carrier: shipment.carrier } : {}),
        }, { at: new Date().toISOString(), type, detail: 'fake_printful_shipment' }, ['paid', 'in_production']);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.startsWith('invalid_transition:')) return { ok: false, error: msg };
        throw err;
      }
      if (!updated) return { ok: false, error: `unknown_order:${orderId}` };
      markEventSeen(ledger, id, orderId, rail);
      return { ok: true, order: updated };
    }
    return { ok: false, error: `unsupported_event:${type || 'missing'}` };
  });
}
export function handlePrintifySandboxEvent(
  ledger: OrderLedger, event: Record<string, unknown>, pinnedProviderId: string,
): WebhookOutcome {
  if (!isPlainRecord(event)) return { ok: false, error: 'invalid_event' };
  const rail = 'printify';
  return runSyncTx(ledger, () => {
    const id = eventId(event);
    if (hasSeenEvent(ledger, id, rail)) return { ok: false, error: `duplicate_event:${id}` };
    const providerId = String((event as { providerId?: unknown }).providerId ?? '');
    if (providerId !== pinnedProviderId) {
      return { ok: false, error: `provider_drift:${providerId || 'missing'}` };
    }
    const type = eventType(event);
    const orderId = eventOrderId(event);
    const order = ledger.get(orderId);
    if (!order) return { ok: false, error: `unknown_order:${orderId}` };
    if (order.rail !== 'printify') {
      return { ok: false, error: `rail_mismatch:${order.rail}` };
    }
    if (order.providerId && order.providerId !== providerId) {
      return { ok: false, error: `provider_drift:${providerId || 'missing'}` };
    }
    if (type === 'order:shipment-created' || type === 'order:shipment-delivered') {
      const status: PodOrderStatus = type === 'order:shipment-delivered' ? 'delivered' : 'shipped';
      const expected: readonly PodOrderStatus[] = status === 'shipped' ? ['paid', 'in_production'] : ['shipped'];
      if (!expected.includes(order.status)) {
        return { ok: false, error: `invalid_transition:${order.status}->${status}` };
      }
      const data = isPlainRecord(event.data) ? event.data : {};
      let updated: PodOrder | undefined;
      try {
        updated = ledger.update(orderId, { status, ...(typeof data.tracking === 'string' ? { trackingCode: data.tracking } : {}), ...(typeof data.carrier === 'string' ? { carrier: data.carrier } : {}), }, { at: new Date().toISOString(), type }, expected);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.startsWith('invalid_transition:')) return { ok: false, error: msg };
        throw err;
      }
      if (!updated) return { ok: false, error: `unknown_order:${orderId}` };
      markEventSeen(ledger, id, orderId, rail);
      return { ok: true, order: updated };
    }
    return { ok: false, error: `unsupported_event:${type || 'missing'}` };
  });
}
export async function handleStripeSandboxEventAsync(ledger: AnyOrderLedger, event: Record<string, unknown>): Promise<WebhookOutcome> {
  if (!isPlainRecord(event)) return { ok: false, error: 'invalid_event' };
  const rail = 'stripe';
  return getLedgerLock(ledger).acquire(async () => {
    const id = eventId(event);
    if (await hasSeenEventAsync(ledger, id, rail)) {
      return { ok: false, error: `duplicate_event:${id}` };
    }
    if (eventType(event) !== 'checkout.session.completed') {
      return { ok: false, error: `unsupported_event:${eventType(event) || 'missing'}` };
    }
    const orderId = eventOrderId(event);
    const order = await ledger.get(orderId);
    if (!order) return { ok: false, error: `unknown_order:${orderId}` };
    if (order.status !== 'pending_payment') return { ok: false, error: `invalid_transition:${order.status}->paid` };
    const prior = cloneOrder(order);
    let updated: PodOrder | undefined;
    try {
      updated = await ledger.update(orderId, { status: 'paid' }, { at: new Date().toISOString(), type: 'stripe.checkout.session.completed' }, ['pending_payment']);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('invalid_transition:')) return { ok: false, error: msg };
      throw err;
    }
    if (!updated) return { ok: false, error: `unknown_order:${orderId}` };
    await markEventSeenAsync(ledger, id, orderId, rail, prior, updated);
    return { ok: true, order: updated };
  });
}
export async function handlePrintfulSandboxEventAsync(ledger: AnyOrderLedger, event: Record<string, unknown>): Promise<WebhookOutcome> {
  if (!isPlainRecord(event)) return { ok: false, error: 'invalid_event' };
  const rail = 'printful-v2';
  return getLedgerLock(ledger).acquire(async () => {
    const id = eventId(event);
    if (await hasSeenEventAsync(ledger, id, rail)) {
      return { ok: false, error: `duplicate_event:${id}` };
    }
    const type = eventType(event);
    const orderId = eventOrderId(event);
    const order = await ledger.get(orderId);
    if (!order) return { ok: false, error: `unknown_order:${orderId}` };
    if (order.rail !== 'printful-v2') return { ok: false, error: `rail_mismatch:${order.rail}` };
    const data = isPlainRecord(event.data) ? event.data : {};
    const shipment = isPlainRecord(data.shipment) ? data.shipment : {};
    const prior = cloneOrder(order);
    if (type === 'order.in_production' || type === 'package_in_production') {
      if (order.status !== 'paid') return { ok: false, error: `invalid_transition:${order.status}->in_production` };
      let updated: PodOrder | undefined;
      try {
        updated = await ledger.update(orderId, { status: 'in_production' }, { at: new Date().toISOString(), type }, ['paid']);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.startsWith('invalid_transition:')) return { ok: false, error: msg };
        throw err;
      }
      if (!updated) return { ok: false, error: `unknown_order:${orderId}` };
      await markEventSeenAsync(ledger, id, orderId, rail, prior, updated);
      return { ok: true, order: updated };
    }
    if (type === 'order.shipped' || type === 'package_shipped') {
      if (order.status !== 'paid' && order.status !== 'in_production') return { ok: false, error: `invalid_transition:${order.status}->shipped` };
      let updated: PodOrder | undefined;
      try {
        updated = await ledger.update(orderId, {
          status: 'shipped',
          ...(typeof shipment.tracking_code === 'string' ? { trackingCode: shipment.tracking_code } : {}),
          ...(typeof shipment.carrier === 'string' ? { carrier: shipment.carrier } : {}),
        }, { at: new Date().toISOString(), type, detail: 'fake_printful_shipment' }, ['paid', 'in_production']);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.startsWith('invalid_transition:')) return { ok: false, error: msg };
        throw err;
      }
      if (!updated) return { ok: false, error: `unknown_order:${orderId}` };
      await markEventSeenAsync(ledger, id, orderId, rail, prior, updated);
      return { ok: true, order: updated };
    }
    return { ok: false, error: `unsupported_event:${type || 'missing'}` };
  });
}
export async function handlePrintifySandboxEventAsync(
  ledger: AnyOrderLedger, event: Record<string, unknown>, pinnedProviderId: string,
): Promise<WebhookOutcome> {
  if (!isPlainRecord(event)) return { ok: false, error: 'invalid_event' };
  const rail = 'printify';
  return getLedgerLock(ledger).acquire(async () => {
    const id = eventId(event);
    if (await hasSeenEventAsync(ledger, id, rail)) {
      return { ok: false, error: `duplicate_event:${id}` };
    }
    const providerId = String((event as { providerId?: unknown }).providerId ?? '');
    if (providerId !== pinnedProviderId) return { ok: false, error: `provider_drift:${providerId || 'missing'}` };
    const type = eventType(event);
    const orderId = eventOrderId(event);
    const order = await ledger.get(orderId);
    if (!order) return { ok: false, error: `unknown_order:${orderId}` };
    if (order.rail !== 'printify') return { ok: false, error: `rail_mismatch:${order.rail}` };
    if (order.providerId && order.providerId !== providerId) {
      return { ok: false, error: `provider_drift:${providerId || 'missing'}` };
    }
    if (type === 'order:shipment-created' || type === 'order:shipment-delivered') {
      const status: PodOrderStatus = type === 'order:shipment-delivered' ? 'delivered' : 'shipped';
      const expected: readonly PodOrderStatus[] = status === 'shipped' ? ['paid', 'in_production'] : ['shipped'];
      if (!expected.includes(order.status)) return { ok: false, error: `invalid_transition:${order.status}->${status}` };
      const data = isPlainRecord(event.data) ? event.data : {};
      const prior = cloneOrder(order);
      let updated: PodOrder | undefined;
      try {
        updated = await ledger.update(orderId, { status, ...(typeof data.tracking === 'string' ? { trackingCode: data.tracking } : {}), ...(typeof data.carrier === 'string' ? { carrier: data.carrier } : {}), }, { at: new Date().toISOString(), type }, expected);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.startsWith('invalid_transition:')) return { ok: false, error: msg };
        throw err;
      }
      if (!updated) return { ok: false, error: `unknown_order:${orderId}` };
      await markEventSeenAsync(ledger, id, orderId, rail, prior, updated);
      return { ok: true, order: updated };
    }
    return { ok: false, error: `unsupported_event:${type || 'missing'}` };
  });
}
export { KILN_D1_SCHEMA_SQL, createAsyncD1OrderLedger, createSqliteOrderLedger } from './D1OrderLedger.js';
export type { AsyncOrderLedger, D1DatabaseLike, SqliteDbLike } from './D1OrderLedger.js';
