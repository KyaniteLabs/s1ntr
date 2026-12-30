import { buildTemporalArtifact, type TemporalArtifact, type TemporalArtifactOptions, } from '../../creative-intelligence/temporal/TemporalArtifact.js';
export interface TemporalArtifactGenerationSeam { generate(options: TemporalArtifactOptions): TemporalArtifact; }
export class TemporalArtifactGenerator implements TemporalArtifactGenerationSeam {
  generate(options: TemporalArtifactOptions): TemporalArtifact { return buildTemporalArtifact(options); }
}
