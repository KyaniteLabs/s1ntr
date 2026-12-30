export interface LatheProfile { points: Array<{ height: number; radius: number }>; foldCount: number; rippleAmplitude: number; }
export interface ShapeParams { height: number; baseRadius: number; profile: LatheProfile; roughness: number; }
const SEMITONE_RATIO = Math.pow(2, 1 / 12);
const MIN_RADIUS = 0.1;
const MAX_RADIUS = 2.0;
const MIN_HEIGHT = 0.5;
const MAX_HEIGHT = 4.0;
const DEFAULT_PROFILE_POINTS = 32;
export function mapVoiceToShape(
  rms: number, frequency: number, _energy: number, warmth: number = 0.5, isOnset: boolean = false,
): ShapeParams {
  const energyNorm = Math.min(rms * 3, 1);
  const baseRadius = MIN_RADIUS + energyNorm * (MAX_RADIUS - MIN_RADIUS);
  let heightMultiplier = 1.0;
  if (frequency > 20) {
    const semitonesFromA4 = 12 * Math.log2(frequency / 440);
    heightMultiplier = Math.pow(SEMITONE_RATIO, semitonesFromA4);
    heightMultiplier = Math.max(0.125, Math.min(8, heightMultiplier));
  }
  const height = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, 1.5 * heightMultiplier));
  const profile = generateLatheProfile(baseRadius, height, warmth, rms, isOnset);
  const roughness = Math.max(0, 1 - warmth);
  return { height, baseRadius, profile, roughness };
}
function generateLatheProfile(
  baseRadius: number, height: number, warmth: number, rms: number, isOnset: boolean,
): LatheProfile {
  const points: Array<{ height: number; radius: number }> = [];
  const n = DEFAULT_PROFILE_POINTS;
  const foldCount = Math.round(3 + warmth * 9);
  const rippleAmplitude = Math.min(rms * 0.4, 0.3);
  const onsetBoost = isOnset ? 1.2 : 1.0;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const envelope = Math.sin(t * Math.PI);
    const warmthMod = 1 - (1 - warmth) * 0.3 * Math.sin(t * Math.PI * 3);
    const ripple = rippleAmplitude * Math.sin(t * foldCount * Math.PI * 2);
    const radius = baseRadius * envelope * warmthMod * onsetBoost * (1 + ripple);
    points.push({ height: t * height, radius: Math.max(MIN_RADIUS * 0.5, Math.min(MAX_RADIUS, radius)), });
  }
  return { points, foldCount, rippleAmplitude };
}
export function mapVoiceToShapeSequence(
  frames: Array<{ rms: number; frequency: number; energy: number; warmth: number; isOnset: boolean }>, smoothing: number = 0.3,
): ShapeParams[] {
  const shapes: ShapeParams[] = [];
  let prevShape: ShapeParams | null = null;
  for (const frame of frames) {
    const raw = mapVoiceToShape(frame.rms, frame.frequency, frame.energy, frame.warmth, frame.isOnset,);
    if (prevShape && smoothing > 0) {
      const s = smoothing;
      raw.height = prevShape.height * s + raw.height * (1 - s);
      raw.baseRadius = prevShape.baseRadius * s + raw.baseRadius * (1 - s);
      raw.roughness = prevShape.roughness * s + raw.roughness * (1 - s);
    }
    shapes.push(raw);
    prevShape = raw;
  }
  return shapes;
}
