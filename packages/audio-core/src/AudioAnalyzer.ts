import type { AudioAnalysisResult, VisualMappingParams } from './types.js';
import { extractFeatures } from './AudioExtractor.js';
import { detectPitch } from './PitchExtractor.js';
import { extractTimbre } from './TimbreExtractor.js';
import { mapToVisualParams } from './AudioToVisualMapper.js';
export class AudioAnalyzer {
  analyze(buffer: Float32Array, sampleRate: number = 44100): AudioAnalysisResult {
    const features = extractFeatures(buffer);
    const pitch = detectPitch(buffer, sampleRate);
    const timbre = extractTimbre(features);
    return { features, pitch, timbre, timestamp: Date.now() };
  }
  getVisualMapping(result: AudioAnalysisResult): VisualMappingParams { return mapToVisualParams(result.features, result.pitch, result.timbre); }
}
