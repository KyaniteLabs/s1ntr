export type SleepDepth = 'micro' | 'deep';
export interface SleepScheduleConfig {
  microIdleMinutes?: number;
  deepIdleMinutes?: number;
  maxDreamsPerHour?: number;
  minDreamSpacingMinutes?: number;
  activityWindowHours?: number;
  reservationTtlMinutes?: number;
  capacityPermit?: () => boolean;
}
export type SleepHoldReason = | 'no-history' | 'user-active' | 'rate-limited' | 'spacing' | 'reserved' | 'no-capacity';
export interface DreamReservation { id: string; depth: SleepDepth; startedAt: number; abortRequested: boolean; }
export interface ActivitySample { timestamp: number; type: 'generation' | 'interaction' | 'command'; }
export interface SleepSchedulerSnapshot {
  activityLog: ActivitySample[];
  lastDreamAt: number | null;
  dreamsThisHour: number;
  currentHourBucket: number;
  activeReservation?: DreamReservation | null;
}
export interface SleepState {
  isAwake: boolean;
  sleepPressure: number;
  idleMinutes: number;
  lastDreamAt: number | null;
  dreamsThisHour: number;
  currentHourBucket: number;
  recommendedDepth: SleepDepth | null;
  holdReason: SleepHoldReason | null;
  capacityAuthorization: 'permitted' | 'denied' | 'not-checked';
}
const DEFAULT_CONFIG: Required<Omit<SleepScheduleConfig, 'capacityPermit'>> = { microIdleMinutes: 5, deepIdleMinutes: 30, maxDreamsPerHour: 6, minDreamSpacingMinutes: 3, activityWindowHours: 24, reservationTtlMinutes: 60, };
export class SleepScheduler {
  private readonly config: Required<Omit<SleepScheduleConfig, 'capacityPermit'>>;
  private readonly capacityPermit?: () => boolean;
  private activityLog: ActivitySample[] = [];
  private activeReservation: DreamReservation | null = null;
  private reservationSeq = 0;
  private lastDreamAt: number | null = null;
  private dreamsThisHour = 0;
  private currentHourBucket = 0;
  constructor(config?: SleepScheduleConfig) {
    const { capacityPermit, ...rest } = config ?? {};
    this.config = { ...DEFAULT_CONFIG, ...rest };
    this.capacityPermit = capacityPermit;
  }
  recordActivity(type: ActivitySample['type'] = 'interaction'): void {
    this.activityLog.push({ timestamp: Date.now(), type, });
    const cutoff = Date.now() - this.config.activityWindowHours * 60 * 60 * 1000;
    this.activityLog = this.activityLog.filter(a => a.timestamp > cutoff);
    const reservation = this.currentReservation(Date.now());
    if (reservation) reservation.abortRequested = true;
  }
  getState(): SleepState {
    const now = Date.now();
    const lastActivity = this.getLastActivityTime();
    const idleMinutes = lastActivity ? (now - lastActivity) / 60_000 : Infinity;
    const sleepPressure = 1 / (1 + Math.exp(-(idleMinutes - 15) / 5));
    const hourBucket = Math.floor(now / (60 * 60 * 1000));
    if (hourBucket !== this.currentHourBucket) {
      this.currentHourBucket = hourBucket;
      this.dreamsThisHour = 0;
    }
    const rateLimitOk = this.dreamsThisHour < this.config.maxDreamsPerHour;
    const spacingOk = !this.lastDreamAt || (now - this.lastDreamAt) > this.config.minDreamSpacingMinutes * 60 * 1000;
    const reserved = this.currentReservation(now) !== null;
    let holdReason: SleepHoldReason | null = null;
    if (lastActivity === null) holdReason = 'no-history';
    else if (idleMinutes < this.config.microIdleMinutes) holdReason = 'user-active';
    else if (reserved) holdReason = 'reserved';
    else if (!rateLimitOk) holdReason = 'rate-limited';
    else if (!spacingOk) holdReason = 'spacing';
    let capacityAuthorization: SleepState['capacityAuthorization'] = 'not-checked';
    if (holdReason === null && this.capacityPermit) {
      capacityAuthorization = this.capacityPermit() ? 'permitted' : 'denied';
      if (capacityAuthorization === 'denied') holdReason = 'no-capacity';
    }
    let recommendedDepth: SleepDepth | null = null;
    if (holdReason === null) { recommendedDepth = idleMinutes >= this.config.deepIdleMinutes ? 'deep' : 'micro'; }
    return {
      isAwake: idleMinutes < this.config.microIdleMinutes,
      sleepPressure,
      idleMinutes,
      lastDreamAt: this.lastDreamAt,
      dreamsThisHour: this.dreamsThisHour,
      currentHourBucket: this.currentHourBucket,
      recommendedDepth,
      holdReason,
      capacityAuthorization,
    };
  }
  shouldDream(): SleepDepth | null { return this.getState().recommendedDepth; }
  beginDream(): DreamReservation | null {
    const depth = this.shouldDream();
    if (!depth) return null;
    return this.reserve(depth);
  }
  reserveForced(depth: SleepDepth): DreamReservation | null {
    if (this.currentReservation(Date.now())) return null;
    return this.reserve(depth);
  }
  getActiveReservation(): DreamReservation | null {
    const r = this.currentReservation(Date.now());
    return r ? { ...r } : null;
  }
  abortDream(reservationId: string): boolean {
    if (this.activeReservation?.id !== reservationId) return false;
    this.activeReservation = null;
    return true;
  }
  serialize(): SleepSchedulerSnapshot {
    return {
      activityLog: [...this.activityLog],
      lastDreamAt: this.lastDreamAt,
      dreamsThisHour: this.dreamsThisHour,
      currentHourBucket: this.currentHourBucket,
      activeReservation: this.activeReservation ? { ...this.activeReservation } : null,
    };
  }
  deserialize(state: SleepSchedulerSnapshot): void {
    this.activityLog = [...state.activityLog];
    this.lastDreamAt = state.lastDreamAt;
    this.dreamsThisHour = state.dreamsThisHour;
    this.currentHourBucket = state.currentHourBucket;
    this.activeReservation = state.activeReservation ? { ...state.activeReservation } : null;
  }
  markDreamCompleted(reservationId?: string): void {
    this.lastDreamAt = Date.now();
    if (reservationId !== undefined) {
      if (this.activeReservation?.id === reservationId) this.activeReservation = null;
      return;
    }
    this.dreamsThisHour++;
  }
  private reserve(depth: SleepDepth): DreamReservation {
    const now = Date.now();
    const hourBucket = Math.floor(now / (60 * 60 * 1000));
    if (hourBucket !== this.currentHourBucket) {
      this.currentHourBucket = hourBucket;
      this.dreamsThisHour = 0;
    }
    this.dreamsThisHour++;
    this.reservationSeq++;
    this.activeReservation = {
      id: `dream-${now}-${this.reservationSeq}`,
      depth,
      startedAt: now,
      abortRequested: false,
    };
    return { ...this.activeReservation };
  }
  private currentReservation(now: number): DreamReservation | null {
    const r = this.activeReservation;
    if (!r) return null;
    if (now - r.startedAt > this.config.reservationTtlMinutes * 60_000) {
      this.activeReservation = null;
      return null;
    }
    return r;
  }
  getActiveHours(): number[] {
    if (this.activityLog.length < 10) return [];
    const hourCounts = new Array(24).fill(0) as number[];
    for (const sample of this.activityLog) {
      const hour = new Date(sample.timestamp).getHours();
      hourCounts[hour]++;
    }
    const median = [...hourCounts].sort((a, b) => a - b)[12];
    const activeHours: number[] = [];
    for (let h = 0; h < 24; h++) {
      if (hourCounts[h] > median) activeHours.push(h);
    }
    return activeHours;
  }
  getEstimatedBedtime(): number | null {
    const activeHours = this.getActiveHours();
    if (activeHours.length < 3) return null;
    const sorted = [...activeHours].sort((a, b) => a - b);
    for (let i = sorted.length - 1; i > 0; i--) {
      if (sorted[i] - sorted[i - 1] > 2) { return sorted[i - 1] + 1; }
    }
    return null;
  }
  private getLastActivityTime(): number | null {
    if (this.activityLog.length === 0) return null;
    return Math.max(...this.activityLog.map(a => a.timestamp));
  }
  reset(): void {
    this.activityLog = [];
    this.lastDreamAt = null;
    this.dreamsThisHour = 0;
    this.activeReservation = null;
  }
  get activityCount(): number { return this.activityLog.length; }
}
