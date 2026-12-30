export function probeFrameLit(timeoutMs: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let frame = 0;
    const timer = setTimeout(() => { cancelAnimationFrame(frame); resolve(false); }, timeoutMs);
    frame = requestAnimationFrame(() => {
      clearTimeout(timer);
      try {
        const canvas = document.querySelector('canvas');
        if (!canvas || canvas.width === 0 || canvas.height === 0) { resolve(false); return; }
        let px: ArrayLike<number> | null = null;
        const gl = (canvas.getContext('webgl') || canvas.getContext('webgl2')) as WebGLRenderingContext | null;
        if (gl) {
          const buf = new Uint8Array(canvas.width * canvas.height * 4);
          gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, buf);
          px = buf;
        } else {
          const ctx = canvas.getContext('2d');
          if (ctx) px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        }
        let lit = false;
        if (px) {
          for (let i = 0; i < px.length; i += 4) {
            if (px[i] > 0 || px[i + 1] > 0 || px[i + 2] > 0) { lit = true; break; }
          }
        }
        resolve(lit);
      } catch { resolve(false); }
    });
  });
}
export type InteractionTarget = 'control' | 'canvas-pointer' | 'none' | 'error';
export interface InteractionObservation { actions: number; stateChanged: boolean | null; target: InteractionTarget; animated?: boolean; }
export type ProbeLedger = { timers: number; settled: boolean };
export function settleInteractionProbe(reconcileToken = ''): void {
  const root = globalThis as { __liminalContainmentCensus?: { timers: number }; __liminalReconcileProbeTimers?: (token: string, delta: number) => void; __liminalProbe?: ProbeLedger; };
  const ledger = root.__liminalProbe;
  if (!ledger || ledger.settled) return;
  ledger.settled = true;
  if (reconcileToken && typeof root.__liminalReconcileProbeTimers === 'function') { root.__liminalReconcileProbeTimers(reconcileToken, ledger.timers); } else if (root.__liminalContainmentCensus && !Object.isFrozen(root.__liminalContainmentCensus)) { root.__liminalContainmentCensus.timers -= ledger.timers; }
}
export async function probeInteraction(reconcileToken = ''): Promise<InteractionObservation> {
  const settleMs = 100;
  const root = globalThis as { __liminalContainmentCensus?: { timers: number }; __liminalReconcileProbeTimers?: (token: string, delta: number) => void; __liminalProbe?: ProbeLedger; };
  const readTimers = () => root.__liminalContainmentCensus?.timers ?? 0;
  const ledger: ProbeLedger = { timers: 0, settled: false };
  root.__liminalProbe = ledger;
  const origPerfNow = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now.bind(performance) : null;
  const origDateNow = Date.now.bind(Date);
  const origRaf = typeof globalThis.requestAnimationFrame === 'function' ? globalThis.requestAnimationFrame.bind(globalThis) : null;
  const origCaf = typeof globalThis.cancelAnimationFrame === 'function' ? globalThis.cancelAnimationFrame.bind(globalThis) : null;
  const restoreClock = () => {
    if (origPerfNow) { try { Object.defineProperty(performance, 'now', { value: origPerfNow, configurable: true, writable: true }); } catch { /* ignore */ } }
    try { Date.now = origDateNow; } catch { /* ignore */ }
    if (origRaf) { try { globalThis.requestAnimationFrame = origRaf; } catch { /* ignore */ } }
    if (origCaf) { try { globalThis.cancelAnimationFrame = origCaf; } catch { /* ignore */ } }
  };
  try {
    const basePerfNow = origPerfNow ? origPerfNow() : 0;
    const baseDateNow = origDateNow();
    const virtualOffsetMs = 0;
    let rafId = 1;
    const rafQueue = new Map<number, FrameRequestCallback>();
    const hasRafOverride = Boolean(origRaf);
    if (origPerfNow) {
      try { Object.defineProperty(performance, 'now', { value: () => basePerfNow + virtualOffsetMs, configurable: true, writable: true }); } catch { /* ignore */ }
    }
    try { Date.now = () => baseDateNow + virtualOffsetMs; } catch { /* ignore */ }
    if (hasRafOverride) {
      try {
        globalThis.requestAnimationFrame = (cb: FrameRequestCallback): number => {
          const id = rafId++;
          rafQueue.set(id, cb);
          return id;
        };
        globalThis.cancelAnimationFrame = (id: number): void => { rafQueue.delete(id); };
      } catch { /* ignore */ }
    }
    const stepFrozenFrame = () => {
      const pending = Array.from(rafQueue.values());
      rafQueue.clear();
      const ts = basePerfNow + virtualOffsetMs;
      for (const cb of pending) {
        try { cb(ts); } catch { /* sketch frame error */ }
      }
    };
    const read = () => `${document.documentElement.innerHTML}|${Array.from(document.querySelectorAll('canvas')).map(canvas => { try { return canvas.toDataURL(); } catch { return ''; } }).join('|')}`;
    const wait = (callback: () => void) => {
      if (ledger.settled) throw new Error('PROBE_DEADLINE_PASSED');
      const counted = readTimers();
      const scheduled: unknown = setTimeout(callback, settleMs);
      ledger.timers += readTimers() - counted;
      if (scheduled === 0) throw new Error('PROBE_TIMER_REFUSED');
    };
    const snapshot = () => new Promise<string>(resolve => {
      let done = false;
      const finish = () => { if (done) return; done = true; try { resolve(read()); } catch { resolve(''); } };
      if (origRaf && !hasRafOverride) origRaf(finish);
      wait(finish);
    });
    const settle = () => new Promise<void>(resolve => wait(resolve));
    const control = document.querySelector<Element>('button:not([disabled]), [role="button"], input[type="range"]');
    let canvas: HTMLCanvasElement | undefined;
    let canvasArea = 0;
    for (const candidate of Array.from(document.querySelectorAll('canvas'))) {
      const box = candidate.getBoundingClientRect();
      if (box.width > 0 && box.height > 0 && box.width * box.height > canvasArea) {
        canvas = candidate;
        canvasArea = box.width * box.height;
      }
    }
    if (!control && !canvas) return { actions: 0, stateChanged: false, target: 'none' };
    if (hasRafOverride && canvas) await settle();
    let animated = false;
    const attempt = async (act: () => void): Promise<boolean | null> => {
      if (hasRafOverride) stepFrozenFrame();
      const idle = hasRafOverride ? read() : await snapshot();
      await settle();
      if (hasRafOverride) stepFrozenFrame();
      const before = hasRafOverride ? read() : await snapshot();
      act();
      await settle();
      if (hasRafOverride) stepFrozenFrame();
      const after = hasRafOverride ? read() : await snapshot();
      if (idle !== before) {
        animated = true;
        return null;
      }
      return after !== before;
    };
    const attempts: Array<{ target: InteractionTarget; result: boolean | null }> = [];
    if (control) {
      const result = await attempt(() => {
        if (control instanceof HTMLInputElement && control.type === 'range') {
          const minimum = Number(control.min || 0);
          const maximum = Number(control.max || 100);
          const current = Number(control.value || 0);
          const stepVal = Number(control.step || 1) || 1;
          control.value = current >= maximum
            ? String(Math.max(minimum, current - stepVal))
            : String(Math.min(maximum, current + stepVal));
          control.dispatchEvent(new Event('input', { bubbles: true }));
          control.dispatchEvent(new Event('change', { bubbles: true }));
        } else { control.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); }
      });
      attempts.push({ target: 'control', result });
    }
    if (canvas && !attempts.some(made => made.result === true)) {
      const box = canvas.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      const result = await attempt(() => {
        const hit = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) : null;
        const receiver: Element = hit ?? canvas;
        const at = { clientX: x, clientY: y, bubbles: true, cancelable: true };
        const Pointer = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
        for (const [Kind, type] of [[Pointer, 'pointermove'], [MouseEvent, 'mousemove'], [Pointer, 'pointerdown'], [MouseEvent, 'mousedown'], [Pointer, 'pointerup'], [MouseEvent, 'mouseup'], [MouseEvent, 'click']] as const) { receiver.dispatchEvent(new Kind(type, { ...at, pointerId: 1, isPrimary: true } as PointerEventInit)); }
      });
      attempts.push({ target: 'canvas-pointer', result });
    }
    const credited = attempts.find(made => made.result === true);
    const stateChanged = credited ? true : attempts.some(made => made.result === null) ? null : false;
    return { actions: attempts.length, stateChanged, target: (credited ?? attempts[attempts.length - 1]).target, ...(animated ? { animated: true } : {}), };
  } catch { return { actions: 0, stateChanged: null, target: 'error' }; } finally {
    restoreClock();
    if (!ledger.settled) {
      ledger.settled = true;
      if (reconcileToken && typeof root.__liminalReconcileProbeTimers === 'function') { root.__liminalReconcileProbeTimers(reconcileToken, ledger.timers); } else if (root.__liminalContainmentCensus && !Object.isFrozen(root.__liminalContainmentCensus)) { root.__liminalContainmentCensus.timers -= ledger.timers; }
    }
  }
}
