import { ForgettingCurve, type DecayableItem } from './ForgettingCurve.js';
import { Logger } from '../utils/Logger.js';
export interface BudgetItem extends DecayableItem { id: string; }
export interface PrunableStore { getSize(): number; getItems(): BudgetItem[]; evict(ids: readonly string[]): readonly string[]; }
export interface EvictionReceipt {
  store: string;
  sizeBefore: number;
  sizeAfter: number;
  threshold: number;
  chosen: string[];
  evicted: string[];
  missed: string[];
  unexpected: string[];
  overThreshold: boolean;
}
export interface StoreBudget { maxSize: number; targetUtilization?: number; }
export interface MemoryBudgetConfig { storeBudgets: Record<string, StoreBudget>; verbose?: boolean; }
export interface StoreHealth { name: string; size: number; budget: number; utilization: number; pruned: number; isHealthy: boolean; }
export interface MemoryHealthReport { stores: StoreHealth[]; totalItems: number; totalBudget: number; overallUtilization: number; isHealthy: boolean; timestamp: string; }
export class MemoryBudget {
  private readonly stores = new Map<string, { store: PrunableStore; budget: Required<StoreBudget> }>();
  private readonly curve: ForgettingCurve;
  private readonly config: { verbose: boolean };
  private lastPruneCounts = new Map<string, number>();
  private lastReceipts = new Map<string, EvictionReceipt>();
  constructor(curve: ForgettingCurve, config?: Omit<MemoryBudgetConfig, 'storeBudgets'>) {
    this.curve = curve;
    this.config = { verbose: config?.verbose ?? true };
  }
  registerStore(name: string, store: PrunableStore, budget: StoreBudget): void {
    this.stores.set(name, { store, budget: { maxSize: budget.maxSize, targetUtilization: budget.targetUtilization ?? 0.9, }, });
    Logger.info('MemoryBudget', `Registered store "${name}" with budget ${budget.maxSize}`);
  }
  unregisterStore(name: string): void {
    this.stores.delete(name);
    this.lastPruneCounts.delete(name);
    this.lastReceipts.delete(name);
  }
  enforce(): number {
    let totalPruned = 0;
    for (const name of this.stores.keys()) { totalPruned += this.enforceStore(name); }
    return totalPruned;
  }
  enforceStore(name: string): number {
    const entry = this.stores.get(name);
    if (!entry) return 0;
    const { store, budget } = entry;
    const sizeBefore = store.getSize();
    const threshold = Math.floor(budget.maxSize * budget.targetUtilization);
    if (sizeBefore <= threshold) {
      this.lastPruneCounts.set(name, 0);
      this.lastReceipts.delete(name);
      return 0;
    }
    const ranked = this.curve.rankByValue(store.getItems());
    const excess = sizeBefore - threshold;
    const chosen = ranked.slice(-excess).reverse().map(({ item }) => item.id);
    const evicted = chosen.length > 0 ? [...store.evict(chosen)] : [];
    const sizeAfter = store.getSize();
    const chosenSet = new Set(chosen);
    const evictedSet = new Set(evicted);
    const receipt: EvictionReceipt = {
      store: name,
      sizeBefore,
      sizeAfter,
      threshold,
      chosen,
      evicted,
      missed: chosen.filter(id => !evictedSet.has(id)),
      unexpected: evicted.filter(id => !chosenSet.has(id)),
      overThreshold: sizeAfter > threshold,
    };
    this.lastReceipts.set(name, receipt);
    this.lastPruneCounts.set(name, evicted.length);
    if (receipt.missed.length > 0 || receipt.unexpected.length > 0 || receipt.overThreshold) {
      Logger.warn('MemoryBudget',
        `Store "${name}" eviction diverged: chose ${chosen.length}, evicted ${evicted.length}, ` +
        `missed ${receipt.missed.length}, unexpected ${receipt.unexpected.length}, ` +
        `size ${sizeBefore} → ${sizeAfter} (threshold ${threshold})`);
    } else if (this.config.verbose && evicted.length > 0) {
      Logger.info('MemoryBudget',
        `Pruned ${evicted.length} items from "${name}" (${sizeBefore} → ${sizeAfter}, budget: ${budget.maxSize})`);
    }
    return evicted.length;
  }
  getLastReceipt(name: string): EvictionReceipt | null { return this.lastReceipts.get(name) ?? null; }
  getHealthReport(): MemoryHealthReport {
    const storeHealths: StoreHealth[] = [];
    let totalItems = 0;
    let totalBudget = 0;
    for (const [name, { store, budget }] of this.stores) {
      const size = store.getSize();
      const utilization = size / budget.maxSize;
      const pruned = this.lastPruneCounts.get(name) ?? 0;
      storeHealths.push({ name, size, budget: budget.maxSize, utilization, pruned, isHealthy: utilization <= 1, });
      totalItems += size;
      totalBudget += budget.maxSize;
    }
    const overallUtilization = totalBudget > 0 ? totalItems / totalBudget : 0;
    const isHealthy = storeHealths.every(s => s.isHealthy);
    return { stores: storeHealths, totalItems, totalBudget, overallUtilization, isHealthy, timestamp: new Date().toISOString(), };
  }
  get storeCount(): number { return this.stores.size; }
  get totalItems(): number {
    let total = 0;
    for (const { store } of this.stores.values()) { total += store.getSize(); }
    return total;
  }
  getStoreBudget(name: string): StoreBudget | null {
    const entry = this.stores.get(name);
    return entry ? { maxSize: entry.budget.maxSize, targetUtilization: entry.budget.targetUtilization } : null;
  }
  reset(): void {
    this.lastPruneCounts.clear();
    this.lastReceipts.clear();
  }
}
