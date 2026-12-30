import { STRUDEL_TEMPO_SCRIPT } from '../../render/strudelTempo.js';
export const STRUDEL_SAMPLE_BANKS: readonly string[] = [
  'https://raw.githubusercontent.com/tidalcycles/Dirt-Samples/master/strudel.json',
  'https://strudel.b-cdn.net/tidal-drum-machines.json',
  'https://strudel.b-cdn.net/tidal-drum-machines-alias.json',
  'https://strudel.b-cdn.net/vcsl.json',
  'https://strudel.b-cdn.net/piano.json',
];
export const STRUDEL_PATTERN_NOOPS: readonly string[] = ['bpm', 'cpm', 'tempo', 'setcpm', 'setbpm'];
export function installMusicRuntime(banks: string[], patternNoops: string[]): void {
  const w = window as unknown as Record<string, unknown>;
  if (typeof w.__sinterMusicRuntime === 'function') { (w.__sinterMusicRuntime as () => boolean)(); return; }
  type StrudelGlobal = { Pattern?: { prototype: Record<string, unknown> }; initStrudel?: () => Promise<unknown>; samples?: (u: string) => Promise<unknown>; };
  let patched = false;
  let booting = false;
  const step = (): boolean => {
    const sd = w.strudel as StrudelGlobal | undefined;
    if (!sd) return false;
    if (!patched && sd.Pattern?.prototype) {
      const proto = sd.Pattern.prototype;
      for (const m of patternNoops) {
        if (typeof proto[m] !== 'function') {
          const isCpm = m === 'cpm' || m === 'setcpm';
          proto[m] = function (this: unknown, v?: unknown) {
            const n = Number(v);
            if (Number.isFinite(n)) {
              if (isCpm && n >= 7.5 && n <= 75) {
                if (typeof w.setcpm === 'function') (w.setcpm as (x: number) => void)(n);
                else if (typeof w.setcps === 'function') (w.setcps as (x: number) => void)(n / 60);
              } else if (!isCpm && n >= 30 && n <= 300) {
                if (typeof w.bpm === 'function') (w.bpm as (x: number) => void)(n);
                else if (typeof w.setcps === 'function') (w.setcps as (x: number) => void)(n / 240);
              }
            }
            return this;
          };
        }
      }
      patched = true;
    }
    if (!booting && typeof sd.initStrudel === 'function' && typeof sd.samples === 'function') {
      booting = true;
      const sdRef = sd;
      w.__sinterStrudelBoot = sd.initStrudel().then(() => Promise.all(banks.map((u) => Promise.race([(sdRef.samples as (x: string) => Promise<unknown>)(u).catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 8000)),])),));
    }
    return patched && booting;
  };
  w.__sinterMusicRuntime = step;
  if (step()) return;
  const timer = setInterval(() => { if (step()) clearInterval(timer); }, 50);
  setTimeout(() => clearInterval(timer), 30_000);
}
export function musicRuntimeScript(): string {
  return STRUDEL_TEMPO_SCRIPT + '<script>(' + installMusicRuntime.toString() + ')(' + JSON.stringify(STRUDEL_SAMPLE_BANKS) + ',' + JSON.stringify(STRUDEL_PATTERN_NOOPS)
    + ');</script>';
}
