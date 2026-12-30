import { readValidatedJson, writeValidatedJson } from '../utils/safeJsonStore.js';
import type { Domain } from '../types/domains.js';
export interface SlotVariant { htmlPath: string; experimentId: string; fitness: number; deployedAt: string; model: string; domain: Domain; }
export interface SiteSlot { id: string; page: string; domains: Domain[]; active: SlotVariant; challenger: SlotVariant | null; }
function isSlotVariant(raw: unknown): raw is SlotVariant {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const v = raw as Partial<SlotVariant>;
  return typeof v.htmlPath === 'string' && typeof v.experimentId === 'string'
    && typeof v.fitness === 'number' && Number.isFinite(v.fitness)
    && typeof v.deployedAt === 'string' && typeof v.model === 'string' && typeof v.domain === 'string';
}
function parseSiteSlots(raw: unknown): SiteSlot[] {
  if (!Array.isArray(raw)) throw new SyntaxError('slots.json must be an array');
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new SyntaxError('invalid slot entry');
    const s = item as Partial<SiteSlot>;
    if (typeof s.id !== 'string' || !s.id.trim() || typeof s.page !== 'string' || !Array.isArray(s.domains)
      || !s.domains.every((d) => typeof d === 'string') || !isSlotVariant(s.active)
      || (s.challenger !== null && !isSlotVariant(s.challenger))) {
      throw new SyntaxError('invalid slot fields');
    }
  }
  return raw as SiteSlot[];
}
export class SlotManager {
  private slots: Map<string, SiteSlot> = new Map();
  constructor(private readonly statePath: string) {}
  async load(): Promise<void> {
    const data = await readValidatedJson(this.statePath, parseSiteSlots, () => [], { tag: 'SlotManager' });
    this.slots.clear();
    for (const slot of data) { this.slots.set(slot.id, slot); }
  }
  async save(): Promise<void> {
    const data = Array.from(this.slots.values());
    await writeValidatedJson(this.statePath, data, parseSiteSlots, { indent: 2 });
  }
  getSlot(id: string): SiteSlot | undefined { return this.slots.get(id); }
  getAllSlots(): SiteSlot[] { return Array.from(this.slots.values()); }
  setSlot(slot: SiteSlot): void { this.slots.set(slot.id, slot); }
  setActive(slotId: string, variant: SlotVariant): void {
    const slot = this.slots.get(slotId);
    if (!slot) throw new Error(`Slot not found: ${slotId}`);
    slot.active = variant;
  }
  setChallenger(slotId: string, variant: SlotVariant): void {
    const slot = this.slots.get(slotId);
    if (!slot) throw new Error(`Slot not found: ${slotId}`);
    slot.challenger = variant;
  }
  clearChallenger(slotId: string): void {
    const slot = this.slots.get(slotId);
    if (!slot) throw new Error(`Slot not found: ${slotId}`);
    slot.challenger = null;
  }
  promoteChallenger(slotId: string): void {
    const slot = this.slots.get(slotId);
    if (!slot) throw new Error(`Slot not found: ${slotId}`);
    if (!slot.challenger) throw new Error(`No challenger to promote for slot: ${slotId}`);
    slot.active = slot.challenger;
    slot.challenger = null;
  }
  needsChallenger(slotId: string): boolean {
    const slot = this.slots.get(slotId);
    if (!slot) return false;
    return slot.challenger === null;
  }
}
