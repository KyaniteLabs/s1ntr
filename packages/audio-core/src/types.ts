export interface AudioFeatures {
  rms: number;
  energy: number;
  spectralCentroid: number;
  spectralFlatness: number;
  zcr: number;
  mfcc: number[];
  loudness: number;
  spectralFlux: number;
  chroma: Float32Array;
  perceptualSharpness: number;
}
export interface PitchData { frequency: number; clarity: number; midi: number; noteName: string; }
export interface TimbreData { brightness: number; roughness: number; warmth: number; noisiness: number; }
export interface AudioAnalysisResult { features: AudioFeatures; pitch: PitchData | null; timbre: TimbreData; timestamp: number; }
export interface PaletteParams { hues: number[]; saturations: number[]; lightness: number[]; }
export interface MotionParams { speed: number; turbulence: number; rhythm: 'smooth' | 'pulsing' | 'chaotic'; }
export interface FormParams { complexity: number; sharpness: number; scale: number; }
export interface DynamicsParams { energy: number; envelope: number[]; onsets: number[]; }
export interface CompositionParams { focalWeight: number; balance: number; }
export interface VisualMappingParams { palette: PaletteParams; motion: MotionParams; form: FormParams; dynamics: DynamicsParams; composition: CompositionParams; }
